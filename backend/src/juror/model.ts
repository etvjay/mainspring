/**
 * The juror's model client.
 *
 * OpenAI-compatible chat completions, temperature 0, JSON object output. The juror reads the config
 * the policy compiler already uses (`POLICY_COMPILER_API_KEY` / `_BASE_URL` / `_MODEL`) so a
 * deployment that can compile prose can also adjudicate it, with `JUROR_*` as the override for a
 * stronger model on the bench. `JUROR_APPEAL_MODEL` names a second model for the appeal pass; with
 * none set the appeal re-reads on the same model with the strict prompt.
 *
 * The key is never logged, never returned by `/health`, and never written into a verdict.
 */
import { PROMPT_VERSION } from "./prompt.ts";
import type { JurorMessage, JurorModel, JurorReply, JurorStatus } from "./types.ts";

export interface JurorSettings {
  apiKey: string;
  model: string;
  baseUrl: string;
  /** Second-pass model. `null` means the appeal uses `model` with the strict prompt. */
  appealModel: string | null;
}

/** Resolves the juror's config, falling back to the policy compiler's when JUROR_* is unset. */
export function jurorSettings(env: NodeJS.ProcessEnv = process.env): JurorSettings | null {
  const apiKey = env.JUROR_API_KEY ?? env.POLICY_COMPILER_API_KEY;
  const model = env.JUROR_MODEL ?? env.POLICY_COMPILER_MODEL;
  if (!apiKey || !model) return null;
  return {
    apiKey,
    model,
    baseUrl: env.JUROR_BASE_URL ?? env.POLICY_COMPILER_BASE_URL ?? "https://api.openai.com/v1",
    appealModel: env.JUROR_APPEAL_MODEL ?? null,
  };
}

/** What `/health` reports. Never the key, never the base URL. */
export function describeJuror(env: NodeJS.ProcessEnv = process.env): JurorStatus {
  const settings = jurorSettings(env);
  return {
    configured: Boolean(settings),
    model: settings?.model ?? null,
    promptVersion: PROMPT_VERSION,
    appealModel: settings?.appealModel ?? null,
  };
}

/** The temperature is pinned, not configurable: a juror that samples is a juror that votes twice. */
const TEMPERATURE = 0;

export interface JurorModelOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Test seam: a fetch that answers without a network. */
  fetchImpl?: typeof fetch;
}

export class OpenAiCompatibleJuror implements JurorModel {
  readonly id: string;
  private readonly options: JurorModelOptions;

  constructor(options: JurorModelOptions) {
    this.options = options;
    this.id = `model:${options.model}`;
  }

  async complete(messages: JurorMessage[]): Promise<JurorReply> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const res = await doFetch(`${this.options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.apiKey}` },
      body: JSON.stringify({
        model: this.options.model,
        temperature: TEMPERATURE,
        response_format: { type: "json_object" },
        messages,
      }),
    });
    if (res.status === 404) {
      // The usual cause is a model id the endpoint does not serve, so name it rather than the URL.
      throw new Error(`the endpoint does not serve model "${this.options.model}" (404); check JUROR_MODEL`);
    }
    if (!res.ok) throw new Error(`the juror model returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { model?: string; choices?: Array<{ message?: { content?: string } }> };
    return { text: body.choices?.[0]?.message?.content ?? "", servedModel: body.model ?? null };
  }
}

/**
 * The configured juror, or a refusal that names what is missing. A service with no model cannot
 * adjudicate: returning a `reject` would settle the milestone at 0 bps on an outage.
 */
export function requireJuror(env: NodeJS.ProcessEnv = process.env): JurorModel {
  const settings = jurorSettings(env);
  if (!settings) {
    throw Object.assign(
      new Error(
        "no juror model configured: set JUROR_API_KEY and JUROR_MODEL (or POLICY_COMPILER_API_KEY and POLICY_COMPILER_MODEL)",
      ),
      { status: 503 },
    );
  }
  return new OpenAiCompatibleJuror({ baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model });
}

/** The model an appeal pass runs on: the configured second model, or the same one under a strict prompt. */
export function appealModel(env: NodeJS.ProcessEnv = process.env): JurorModel {
  const settings = jurorSettings(env);
  if (!settings) return requireJuror(env);
  return new OpenAiCompatibleJuror({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.appealModel ?? settings.model,
  });
}
