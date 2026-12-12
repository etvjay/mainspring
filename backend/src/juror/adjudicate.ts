/**
 * The juror, end to end: clause + evidence in, a grounded graded verdict out.
 *
 * One exchange is: ask the model, then let `verdict.ts` decide whether the reply is a verdict. A
 * reply that fails the gate gets exactly one repair attempt with its own defects quoted back —
 * matching the policy compiler's discipline. A second failure is a refusal, not a retry loop: two
 * more samples of the same prompt are a lottery, and the outcome here moves money.
 *
 * A model that cannot be reached is an error, never a `reject`. A rejection at 0 bps is a decision
 * about the work; an outage is a decision about the service, and settling on it would pay the payee
 * nothing for a reason nobody can appeal.
 *
 * The service never signs. What it returns is the verdict and the exact bytes of the committed
 * reasoning artifact (`content.json` / `content.hash`), which the caller stores and whose hash the
 * graded attestation binds.
 */
import { createHash } from "node:crypto";
import { keccak256, toBytes } from "viem";
import { PROMPT_VERSION, buildMessages, repairPrompt } from "./prompt.ts";
import {
  type AdjudicateInput,
  type Adjudication,
  type GroundingReport,
  type JurorModel,
  type JurorVerdict,
  jurorError,
} from "./types.ts";
import { groundVerdict, refusedVerdict } from "./verdict.ts";

/** Domain separator for the verdict content hash, so the bytes cannot be read as another document. */
export const VERDICT_CONTENT_DOMAIN = "ReactiveEventProtocol/juror-verdict/v1";

/** Two exchanges: the first reply and one repair. Never a sampling loop. */
const DEFAULT_MAX_EXCHANGES = 2;

export interface AdjudicateDeps {
  model: JurorModel;
  /** The strict second-pass prompt, used by the appeal seam. */
  strict?: boolean;
  /** Injected so tests are not clock-dependent. */
  now?: () => Date;
  maxExchanges?: number;
}

/** Whitespace-only input is not a clause: refuse it here so no model call is spent on it. */
function normaliseInput(input: AdjudicateInput): AdjudicateInput {
  if (typeof input.clause !== "string" || input.clause.trim().length === 0) {
    throw jurorError("clause is required: send the clause verbatim from the agreement", 400);
  }
  if (!Array.isArray(input.evidence)) throw jurorError("evidence must be an array of {ref, text?}", 400);
  const seen = new Set<string>();
  const evidence = input.evidence.map((item, index) => {
    const ref = typeof item?.ref === "string" ? item.ref.trim() : "";
    if (!ref) throw jurorError(`evidence item ${index + 1} has no ref`, 400);
    if (seen.has(ref)) throw jurorError(`evidence ref "${ref}" appears twice`, 400);
    seen.add(ref);
    return {
      ref,
      ...(item.mime ? { mime: item.mime } : {}),
      ...(typeof item.text === "string" ? { text: item.text } : {}),
      ...(item.url ? { url: item.url } : {}),
    };
  });
  return {
    clause: input.clause,
    evidence,
    ...(input.gradingScale?.trim() ? { gradingScale: input.gradingScale.trim() } : {}),
    ...(input.context?.trim() ? { context: input.context.trim() } : {}),
  };
}

const sha256 = (text: string) => `0x${createHash("sha256").update(text, "utf8").digest("hex")}`;

/**
 * Stable JSON for the committed artifact: object keys sorted, arrays in order, and finite fractional
 * numbers allowed. The shared `canonicalJson` refuses non-integers by design (event preimages are
 * integers), but a verdict's `confidence` is 0..1, so the artifact gets its own writer rather than a
 * rounded confidence that no longer says what the model said.
 */
function canonicalContentJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("canonicalContentJson: non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalContentJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalContentJson(item)}`).join(",")}}`;
  }
  throw new TypeError(`canonicalContentJson: unsupported ${typeof value}`);
}

/**
 * The input as the artifact records it: the clause and framing verbatim, and each evidence item by
 * fingerprint rather than body, so the committed content stays small and still names exactly what
 * the juror was shown.
 */
function inputFingerprint(input: AdjudicateInput) {
  return {
    clause: input.clause,
    gradingScale: input.gradingScale ?? null,
    context: input.context ?? null,
    evidence: input.evidence.map((item) => ({
      ref: item.ref,
      mime: item.mime ?? null,
      url: item.url ?? null,
      chars: item.text?.length ?? 0,
      sha256: item.text ? sha256(item.text) : null,
    })),
  };
}

export async function adjudicate(input: AdjudicateInput, deps: AdjudicateDeps): Promise<Adjudication> {
  const normalised = normaliseInput(input);
  const maxExchanges = deps.maxExchanges ?? DEFAULT_MAX_EXCHANGES;
  const messages = buildMessages(normalised, { strict: deps.strict });

  let attempts = 0;
  let problems: string[] = ["the model returned no reply"];
  let verdict: JurorVerdict | null = null;
  let grounded = false;

  while (attempts < maxExchanges) {
    attempts += 1;
    let reply: { text: string; servedModel: string | null };
    try {
      reply = await deps.model.complete(messages);
    } catch (error) {
      throw jurorError(`the juror model failed: ${(error as Error).message}`, 502);
    }

    const meta = {
      model: deps.model.id,
      // The endpoint's own served id when it reports one: that is the build that answered.
      modelVersion: reply.servedModel ?? deps.model.id,
      promptVersion: PROMPT_VERSION,
      adjudicatedAt: (deps.now?.() ?? new Date()).toISOString(),
    };

    const result = groundVerdict(reply.text, normalised, meta);
    if (result.grounded) {
      // Accepted. Any problems left are citations that were discarded, kept in the report.
      verdict = result.verdict;
      grounded = true;
      problems = result.problems;
      break;
    }

    // Keep the refusal-shaped verdict from the last attempt so an exhausted loop has something
    // structurally valid to return; the problems below are what a reader needs.
    verdict = result.verdict;
    problems = result.problems;
    if (attempts < maxExchanges) {
      messages.push({ role: "assistant", content: reply.text }, { role: "user", content: repairPrompt(problems) });
    }
  }

  const stamp = {
    model: deps.model.id,
    modelVersion: verdict?.modelVersion ?? deps.model.id,
    promptVersion: PROMPT_VERSION,
    adjudicatedAt: (deps.now?.() ?? new Date()).toISOString(),
  };
  const finalVerdict = grounded && verdict ? verdict : refusedVerdict(stamp);
  const grounding: GroundingReport = {
    status: grounded ? "grounded" : "insufficient_evidence",
    problems: grounded ? problems : problems.length > 0 ? problems : ["the model's verdict could not be grounded"],
    attempts,
  };

  const json = canonicalContentJson({
    domain: VERDICT_CONTENT_DOMAIN,
    schemaVersion: 1,
    promptVersion: PROMPT_VERSION,
    input: inputFingerprint(normalised),
    verdict: finalVerdict,
    grounding,
  });

  return {
    verdict: finalVerdict,
    grounding,
    content: { json, hash: keccak256(toBytes(json)), contentType: "application/json" },
  };
}
