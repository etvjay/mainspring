/**
 * Compiler implementations behind `PolicyCompiler`.
 *
 * Two of them:
 *
 *   - `DeterministicCompiler` parses the sentences of the agreement with explicit rules. It is the
 *     one the tests and the testnet proof run on, so a green gate never depends on a model being
 *     reachable. It is honest about its limits: it understands the shapes it was built for (a
 *     release tag, a list of risks, a numeric bar, an acceptance) and asks a clarifying question
 *     rather than guessing at any other sentence.
 *   - `OpenAiCompatibleCompiler` posts the agreement to an OpenAI-compatible chat endpoint and
 *     parses JSON out of the reply. It is only constructed when a key is configured, and its output
 *     goes through exactly the same grounding gate — a model that invents a sentence is refused.
 *
 * Neither is trusted. `compileAgreement` decides what survives.
 */
import type { CompileInput, CompilerProposal, PolicyCompiler, RawClarification, RawClause } from "./compile.ts";
import { splitSentences } from "./compile.ts";

/** Wording that is a promise without a check. A clause cannot be grounded in any of these. */
const VAGUE_TERMS = [
  "reasonable",
  "reasonably",
  "satisfactory",
  "satisfactorily",
  "as appropriate",
  "timely",
  "in a timely manner",
  "high quality",
  "good faith",
  "best efforts",
  "commercially reasonable",
  "where possible",
  "appropriate",
];

/**
 * A deterministic, rule-based compiler. Same agreement in, same proposal out, always.
 *
 * It reads one sentence at a time and emits at most one clause per sentence. Anything it cannot
 * turn into a check becomes a clarification, so its `clarify` list is the honest record of what
 * prose it could not compile.
 */
export class DeterministicCompiler implements PolicyCompiler {
  readonly id = "deterministic-stub/1";

  async propose(input: CompileInput): Promise<CompilerProposal> {
    const sentences = splitSentences(String(input.agreement ?? ""));
    const clauses: RawClause[] = [];
    const clarify: RawClarification[] = [];
    const unanswered: string[] = [];

    for (const sentence of sentences) {
      const text = sentence.text;
      const lower = text.toLowerCase();
      const vague = VAGUE_TERMS.find((term) => lower.includes(term));

      const sourced = this.releaseClause(text);
      if (sourced) {
        clauses.push(sourced);
        continue;
      }

      const judgement = this.risksClause(text);
      if (judgement) {
        clauses.push(judgement);
        continue;
      }

      const deliverable = this.requiredFileClause(text);
      if (deliverable) {
        clauses.push(deliverable);
        continue;
      }

      const mechanical = this.numericClause(text);
      if (mechanical) {
        clauses.push(mechanical);
        continue;
      }

      const acceptance = this.acceptanceClause(text);
      if (acceptance) {
        clauses.push(acceptance);
        continue;
      }

      if (vague) {
        clarify.push({
          sentence: text,
          question: `"${vague}" is not something a machine can check. What measurable standard settles this?`,
          options: [
            "Name a number (e.g. a count or a percentage) the evidence must reach",
            "Name a document the evidence must include",
            "Delete the sentence and let another clause carry the obligation",
          ],
        });
        continue;
      }

      unanswered.push(text);
    }

    return { clauses, clarify, unanswered };
  }

  /**
   * "…released as tag v1.2 in etvjay/mainspring with a green workflow" →
   * sourced(release.published from github:etvjay/mainspring).
   */
  private releaseClause(text: string): RawClause | null {
    const lower = text.toLowerCase();
    if (!/\brelease/.test(lower)) return null;
    if (!/\btag|tagged\b/.test(lower)) return null;

    const repo = text.match(/\b([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\b/)?.[1];
    if (!repo) return null;
    // "tag v1.4.0", "tagged `v1.2`", "tag matching v*" — the literal tag when one is named.
    const tag = text.match(/\b(?:tag|tagged|tagging)\s+(?:matching\s+)?`?([A-Za-z0-9._-]+)`?/i)?.[1] ?? "v";
    const green = /green|success|pass(?:es|ing)?/.test(lower);

    const assert: Array<Record<string, unknown>> = [
      { path: "repository", op: "==", value: repo },
      { path: "tag", op: "includes", value: tag.replace(/\*$/, "") },
    ];
    if (green) assert.push({ path: "workflowConclusion", op: "==", value: "success" });

    return {
      source: text,
      kind: "sourced",
      threshold: 1,
      evidence: { eventTypes: ["release.published"], fileTypes: [] },
      check: { eventType: "release.published", sourceId: `github:${repo}`, assert },
    };
  }

  /** "…must address the following risks: a, b and c" → judgement with one quote required per risk. */
  private risksClause(text: string): RawClause | null {
    const lower = text.toLowerCase();
    const marker = lower.match(/\brisks?\b/);
    if (!marker) return null;
    const after = text.slice((marker.index ?? 0) + (marker[0]?.length ?? 0));
    const listing = after.match(/:\s*(.+)$/)?.[1] ?? after.match(/\b(?:namely|including)\b\s*(.+)$/i)?.[1];
    if (!listing) return null;

    const risks = listing
      .replace(/\.$/, "")
      .split(/,|;|\band\b/)
      .map((risk) => risk.trim().replace(/^the\s+/i, ""))
      .filter((risk) => risk.length > 0);
    if (risks.length === 0) return null;

    return {
      source: text,
      kind: "judgement",
      threshold: risks.length,
      evidence: { fileTypes: [], eventTypes: [] },
      check: {
        question: `Does the evidence address each named risk: ${risks.join(", ")}?`,
        bar: "One verbatim quote from the evidence for every named risk. A risk with no quote fails.",
        risks,
      },
    };
  }

  /** "the evidence must include handover.md" → mechanical(attachments includes handover.md). */
  private requiredFileClause(text: string): RawClause | null {
    const file = text.match(/\b([A-Za-z0-9._-]+\.(?:md|pdf|txt|csv|json|ya?ml|png|jpg))\b/);
    if (!file) return null;
    if (
      !/\b(include|includes|including|attach|attached|supply|supplied|submit|submitted|evidence|deliverable)\b/i.test(
        text,
      )
    ) {
      return null;
    }
    const name = file[1] as string;
    return {
      source: text,
      kind: "mechanical",
      threshold: 1,
      evidence: { fileTypes: [name.split(".").pop()!.toLowerCase()], eventTypes: [] },
      check: { predicate: { path: "attachments", op: "includes", value: name } },
    };
  }

  /** "at least 40 tests must pass" → mechanical(metrics.testsPassing >= 40). */
  private numericClause(text: string): RawClause | null {
    const match = text.match(/\b(?:at least|no fewer than|minimum of|>=?|≥)\s*(\d+)\s+([A-Za-z][A-Za-z -]*)/i);
    if (!match) return null;
    const value = Number(match[1]);
    const noun = (match[2] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!Number.isFinite(value) || noun.length === 0) return null;
    const field = metricFieldFor(noun);
    if (!field) return null;
    return {
      source: text,
      kind: "mechanical",
      threshold: 1,
      evidence: { fileTypes: [], eventTypes: [] },
      check: { predicate: { path: field, op: ">=", value } },
    };
  }

  /** "the client accepts the handover" → acceptance by the client. */
  private acceptanceClause(text: string): RawClause | null {
    const lower = text.toLowerCase();
    if (!/\baccept(s|ed|ance)?\b/.test(lower)) return null;
    if (!/\b(client|customer|payer)\b/.test(lower)) return null;
    return {
      source: text,
      kind: "acceptance",
      threshold: 1,
      evidence: { fileTypes: [], eventTypes: [] },
      check: { by: "client" },
    };
  }
}

/** Maps a noun phrase in prose onto the manifest metric the evidence is expected to carry. */
function metricFieldFor(noun: string): string | null {
  if (/\bend.to.end\b|\be2e\b/.test(noun)) return "metrics.e2eTestsPassing";
  if (/\btests?\b/.test(noun)) return "metrics.testsPassing";
  if (/\bcoverage\b/.test(noun)) return "metrics.coveragePercent";
  if (/\breviewers?\b/.test(noun)) return "metrics.reviewers";
  if (/\bpages?\b/.test(noun)) return "metrics.pages";
  return null;
}

/**
 * The prompt the model gets. It states the taxonomy and the grounding rule, and asks for JSON. A
 * model that ignores either is corrected by the gate, not by wording here.
 */
export const COMPILE_SYSTEM_PROMPT = `You compile agreement prose into a rubric of checkable clauses.
Return JSON: {"clauses":[{"source":string,"kind":"mechanical"|"sourced"|"judgement"|"acceptance",
"threshold":number,"evidence":{"fileTypes":string[],"eventTypes":string[]},"check":object}],
"clarify":[{"sentence":string,"question":string}]}.
Rules:
- "source" must be a sentence copied verbatim from the agreement. If you cannot copy one, emit nothing.
- mechanical: check = {"predicate":{"path":"metrics.x","op":">=","value":n}}.
- sourced: check = {"eventType":string,"sourceId":string,"assert":[{"path":...,"op":...,"value":...}]}.
- judgement: check = {"question":string,"bar":string,"risks":[string]}, threshold = risks.length.
- acceptance: check = {"by":"client"|"payee"}.
- If a sentence's meaning is not determinable, put it in "clarify" instead of a clause. Never guess.
- Output JSON only.`;

export interface ModelCompilerOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}

/**
 * An OpenAI-compatible chat compiler. Constructed only when a key exists; its proposals are still
 * gated by `compileAgreement`, so a hallucinated sentence is refused rather than signed.
 */
export class OpenAiCompatibleCompiler implements PolicyCompiler {
  readonly id: string;
  private readonly options: ModelCompilerOptions;

  constructor(options: ModelCompilerOptions) {
    this.options = options;
    this.id = `model:${options.model}`;
  }

  async propose(input: CompileInput): Promise<CompilerProposal> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const attachments = (input.attachments ?? [])
      .filter((attachment) => attachment.text)
      .map((attachment) => `--- ${attachment.name} ---\n${attachment.text}`)
      .join("\n\n");
    const res = await doFetch(`${this.options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.apiKey}` },
      body: JSON.stringify({
        model: this.options.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: COMPILE_SYSTEM_PROMPT },
          {
            role: "user",
            content: attachments ? `${input.agreement}\n\nAttachments:\n${attachments}` : input.agreement,
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`policy compiler returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = body.choices?.[0]?.message?.content ?? "";
    return parseProposal(content);
  }
}

/** Parses a model reply into proposals. Anything unparseable becomes a refusal at the gate, not a guess. */
export function parseProposal(content: string): CompilerProposal {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return { clauses: [], clarify: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch {
    return { clauses: [], clarify: [] };
  }
  const record = (parsed ?? {}) as Record<string, unknown>;
  const clauses = Array.isArray(record.clauses) ? (record.clauses as RawClause[]) : [];
  const clarify = Array.isArray(record.clarify) ? (record.clarify as RawClarification[]) : [];
  return { clauses, clarify };
}

/**
 * Chooses a compiler: the model when `POLICY_COMPILER_API_KEY` is set, the deterministic stub
 * otherwise. The chosen compiler's `id` lands in every verdict document.
 */
export function selectCompiler(env: NodeJS.ProcessEnv = process.env): PolicyCompiler {
  const apiKey = env.POLICY_COMPILER_API_KEY;
  const model = env.POLICY_COMPILER_MODEL;
  if (apiKey && model) {
    return new OpenAiCompatibleCompiler({
      baseUrl: env.POLICY_COMPILER_BASE_URL ?? "https://api.openai.com/v1",
      apiKey,
      model,
    });
  }
  return new DeterministicCompiler();
}
