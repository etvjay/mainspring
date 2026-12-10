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
 *     parses JSON out of the reply. Its proposal is validated against the same schema as the stub's,
 *     and a failed reply gets exactly one repair attempt with the validation errors quoted back.
 *     A second failure is a refusal, never a best guess.
 *
 * Neither is trusted. `compileAgreement` decides what survives.
 */
import type { CompileInput, CompilerProposal, PolicyCompiler, RawClarification, RawClause } from "./compile.ts";
import {
  ACCEPTING_PARTIES,
  MAX_JUDGEMENT_RISKS,
  METRIC_FIELDS,
  parseProposalJson,
  validateProposal,
} from "./schema.ts";
import { splitSentences } from "./text.ts";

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

    const take = (clause: RawClause | null) => {
      if (!clause) return false;
      clauses.push({ ...clause, id: `c${clauses.length + 1}` });
      return true;
    };

    for (const sentence of sentences) {
      const text = sentence.text;
      const lower = text.toLowerCase();
      const vague = VAGUE_TERMS.find((term) => lower.includes(term));

      if (take(this.releaseClause(text))) continue;
      if (take(this.risksClause(text))) continue;
      if (take(this.requiredFileClause(text))) continue;
      if (take(this.numericClause(text))) continue;
      if (take(this.acceptanceClause(text))) continue;

      if (vague) {
        clarify.push({
          sentence: text,
          phrase: vague,
          question: `What measurable standard settles "${vague}", which is not something a machine can check?`,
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
        bar: "One verbatim quote from the evidence for every named risk; a risk with no quote fails.",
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
 * The prompt the model gets, in sections so each rule has one place to live:
 *
 *   1. the job and the one output format;
 *   2. the clause taxonomy with the exact check shape and threshold bounds per kind;
 *   3. grounding, which the gate will check verbatim;
 *   4. the evidence vocabulary, so a check cannot name a value the manifest cannot carry;
 *   5. ambiguity, which must become a question that quotes the offending phrase;
 *   6. the writing discipline for every human-facing string;
 *   7. the failure mode: ask, never invent.
 *
 * The schema text is built from the same constants the validator uses, so the prompt cannot drift
 * into promising a field the gate rejects.
 */
export const COMPILE_SYSTEM_PROMPT = `You compile an agreement's prose into a rubric of checkable clauses. You return JSON only.

## 1. Output shape
{"clauses":[{"id":"c1","source":string,"kind":"mechanical"|"sourced"|"judgement"|"acceptance","threshold":number,"evidence":{"fileTypes":string[],"eventTypes":string[]},"check":object}],"clarify":[{"sentence":string,"phrase":string,"question":string}]}
Every clause field is required. Ids are c1, c2, ... in order and unique. No other fields are allowed.

## 2. Clause kinds
- mechanical: check = {"predicate":{"path":string,"op":"<"|"<="|"=="|"!="|">="|">"|"includes"|"exists"|"not-empty","value":string|number|boolean}}. threshold must be 1.
- sourced: check = {"eventType":string,"sourceId":string,"assert":[{"path":claim name,"op":...,"value":...}]}. threshold must be 1, and evidence.eventTypes must list the eventType.
- judgement: check = {"question":string,"bar":string,"risks":string[]}. threshold must equal the number of risks, at most ${MAX_JUDGEMENT_RISKS}.
- acceptance: check = {"by":"${ACCEPTING_PARTIES.join('"|"')}"}. threshold must be 1.

## 3. Grounding
"source" must be one complete sentence copied verbatim from the agreement, including its punctuation. Do not paraphrase, trim, merge or split sentences. A source the agreement did not write is refused and the whole compile fails.

## 4. Evidence vocabulary
A mechanical predicate may read only: attachments, deliverables, or metrics.${METRIC_FIELDS.join(", metrics.")}. Any other path is refused.
A sourced assertion may read only a flat claim name from the producer's event, such as repository, tag or workflowConclusion.
Never name a file, a threshold, a repository, a tag or a producer the agreement did not state.

## 5. Ambiguity
When the prose admits more than one reading, emit a clarify item instead of a clause. Examples: "the report" names no document, "promptly" names no number, "green" names no check, "the client releases payment" names no condition.
Each clarify item:
- "sentence": the complete sentence copied verbatim.
- "phrase": the exact words that caused the ambiguity, copied from that sentence.
- "question": one question that quotes the phrase and asks for the missing fact.
A rubric with any clarify item is not signable, so ask rather than guess.

## 6. Writing
Every question and every clause's question and bar follows these rules:
- No hedging or filler: no "it is important to note", "please note", "basically", "clearly", "simply".
- No vague qualifiers: no "reasonable", "satisfactory", "appropriate", "timely", "good faith", "best efforts".
- Name the actor and the source: never "the system", "the parties", "the platform".
- No em dashes.
- One idea per sentence.
- No marketing adjectives: no "seamless", "robust", "world-class", "powerful".
- Do not invent a threshold, a file name, a source or a fact. If the agreement is silent, ask.

## 7. Failure
If a sentence cannot be compiled without guessing, ask a question about it. If you cannot quote a sentence, do not emit a clause for it. Output JSON only, with no prose before or after.`;

export interface ModelCompilerOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}

/** What `/health` reports: which compiler a compile request will use. Never the key. */
export interface CompilerStatus {
  id: string;
  kind: "deterministic" | "model";
  model: string | null;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * An OpenAI-compatible chat compiler. Constructed only when a key exists; its proposals are still
 * gated by `compileAgreement`, so a hallucinated sentence is refused rather than signed.
 *
 * A reply that fails the schema gets one repair attempt with the validation errors quoted back.
 * A reply that fails again is returned with `errors`, and the gate refuses the whole compile.
 */
export class OpenAiCompatibleCompiler implements PolicyCompiler {
  readonly id: string;
  private readonly options: ModelCompilerOptions;

  constructor(options: ModelCompilerOptions) {
    this.options = options;
    this.id = `model:${options.model}`;
  }

  async propose(input: CompileInput): Promise<CompilerProposal> {
    const agreement = String(input.agreement ?? "");
    const messages: ChatMessage[] = [
      { role: "system", content: COMPILE_SYSTEM_PROMPT },
      { role: "user", content: this.userContent(input) },
    ];
    let problems: string[] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await this.complete(messages);
      const parsed = parseProposalJson(reply);
      if ("error" in parsed) {
        problems = [parsed.error];
      } else {
        const proposal = coerceProposal(parsed.value);
        problems = proposal.errors ?? validateProposal(proposal, agreement);
        if (problems.length === 0) return proposal;
      }

      if (attempt === 0) {
        messages.push(
          { role: "assistant", content: reply },
          {
            role: "user",
            content: `Your reply failed validation:\n- ${problems.join("\n- ")}\nReturn corrected JSON that fixes every problem. Do not add a clause, a source, a number or a file the agreement did not state.`,
          },
        );
      }
    }

    return { clauses: [], clarify: [], errors: problems };
  }

  /** The agreement as the model sees it. Attachments are named and read only when they carry text. */
  private userContent(input: CompileInput): string {
    const attachments = (input.attachments ?? [])
      .filter((attachment) => attachment.text)
      .map((attachment) => `--- ${attachment.name} ---\n${attachment.text}`)
      .join("\n\n");
    return attachments
      ? `${String(input.agreement ?? "")}\n\nAttachments:\n${attachments}`
      : String(input.agreement ?? "");
  }

  private async complete(messages: ChatMessage[]): Promise<string> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const res = await doFetch(`${this.options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.options.apiKey}` },
      body: JSON.stringify({
        model: this.options.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages,
      }),
    });
    if (res.status === 404) {
      // The usual cause is a model id the endpoint does not serve, so name it rather than the URL.
      throw new Error(`the endpoint does not serve model "${this.options.model}" (404); check POLICY_COMPILER_MODEL`);
    }
    if (!res.ok) throw new Error(`policy compiler returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return body.choices?.[0]?.message?.content ?? "";
  }
}

/** Narrows an untyped model reply into a proposal without trusting any of its fields. */
function coerceProposal(value: unknown): CompilerProposal {
  if (!value || typeof value !== "object") {
    return { clauses: [], clarify: [], errors: ["the reply was not a JSON object"] };
  }
  const record = value as Record<string, unknown>;
  const extra = Object.keys(record).filter((key) => !["clauses", "clarify", "unanswered"].includes(key));
  const errors: string[] = [];
  if (extra.length > 0) errors.push(`unknown top-level field(s) ${extra.join(", ")}`);
  if (!Array.isArray(record.clauses)) errors.push("clauses must be an array");
  if (record.clarify !== undefined && !Array.isArray(record.clarify)) errors.push("clarify must be an array");
  if (record.unanswered !== undefined && !Array.isArray(record.unanswered)) errors.push("unanswered must be an array");
  return {
    clauses: Array.isArray(record.clauses) ? (record.clauses as RawClause[]) : [],
    clarify: Array.isArray(record.clarify) ? (record.clarify as RawClarification[]) : [],
    ...(errors.length > 0 ? { errors } : {}),
  };
}

/** Lenient parser kept for callers that only need the clauses. Prefer `parseProposalJson`. */
export function parseProposal(content: string): CompilerProposal {
  const parsed = parseProposalJson(content);
  if ("error" in parsed) return { clauses: [], clarify: [] };
  const proposal = coerceProposal(parsed.value);
  return { clauses: proposal.clauses, clarify: proposal.clarify };
}

/**
 * Chooses a compiler: the model when `POLICY_COMPILER_API_KEY` and `POLICY_COMPILER_MODEL` are set,
 * the deterministic stub otherwise. The chosen compiler's `id` lands in every verdict document.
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

/** Describes the active compiler for `/health` without exposing the key or the base URL. */
export function describeCompiler(env: NodeJS.ProcessEnv = process.env): CompilerStatus {
  const compiler = selectCompiler(env);
  if (compiler instanceof OpenAiCompatibleCompiler) {
    return { id: compiler.id, kind: "model", model: env.POLICY_COMPILER_MODEL ?? null };
  }
  return { id: compiler.id, kind: "deterministic", model: null };
}
