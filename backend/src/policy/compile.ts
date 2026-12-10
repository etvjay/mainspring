/**
 * Compiling an agreement's prose into a rubric.
 *
 * ## What is trusted here, and what is not
 *
 * A compiler — a language model or the deterministic stub in this file — only ever produces a
 * *proposal*. Every proposal then passes a gate that this file owns and the compiler cannot reach:
 *
 *   1. **Grounding.** A clause's `source` must be a verbatim sentence of the agreement. A proposal
 *      that cites a sentence the parties never wrote is refused, not repaired. This is what stops a
 *      model from inventing an obligation and calling it agreed.
 *   2. **Classification.** The `kind` decides who settles the clause and how, so it is validated
 *      against the taxonomy rather than believed.
 *   3. **Ambiguity.** A sentence that cannot be turned into a check without guessing produces a
 *      clarification question instead of a clause. The parties answer it before signing.
 *
 * A rubric is therefore all-or-nothing: if any clause is refused or any sentence is ambiguous, no
 * rubric is emitted. A rubric missing a clause its agreement contains is worse than no rubric,
 * because it would settle a stage against a smaller agreement than the parties made.
 *
 * The output hash is `rubricHash` from `@mainspring/shared` — the same value the registry stores as
 * `policyHash`, so `assertRubricMatches` can later prove the rubric that settled is the rubric signed.
 */
import {
  type Hex,
  PREDICATE_OPS,
  type Predicate,
  type RequiredEvidence,
  type Rubric,
  type RubricClause,
  rubricHash,
  rubricPreimage,
  validateRubric,
} from "@mainspring/shared";

export interface CompileAttachment {
  name: string;
  /** Free-form type label: `pdf`, `text/plain`, `github:repo`… Whatever the caller knows. */
  type?: string;
  /** The attachment's text, when it has one. Binary attachments are named, not read. */
  text?: string;
}

export interface CompileInput {
  agreement: string;
  attachments?: CompileAttachment[];
}

/** A clause as a compiler proposes it: unvalidated, ungrounded, untrusted. */
export interface RawClause {
  /** The sentence of the agreement this clause claims to come from. */
  source: string;
  kind: string;
  threshold?: number;
  evidence?: Partial<RequiredEvidence>;
  check?: Record<string, unknown>;
}

export interface RawClarification {
  /** The sentence whose meaning is being asked about. */
  sentence: string;
  question: string;
  options?: string[];
}

export interface CompilerProposal {
  clauses: RawClause[];
  clarify: RawClarification[];
  /** Any prose the compiler could not turn into a clause and did not ask about. */
  unanswered?: string[];
}

/**
 * The seam a model plugs into. Nothing about the rubric is decided here: an implementation returns
 * proposals and the gate in `compileAgreement` decides what survives.
 */
export interface PolicyCompiler {
  /** Recorded in every verdict document, so a citation can be traced to what produced it. */
  readonly id: string;
  propose(input: CompileInput): Promise<CompilerProposal>;
}

export interface ClauseProvenance {
  clauseId: string;
  source: string;
  /** Index of the sentence in the agreement as split by `splitSentences`. */
  sentenceIndex: number;
  /** Character offset of the sentence in the agreement text. */
  offset: number;
}

export interface Clarification {
  question: string;
  sentence: string;
  options?: string[];
}

export interface Refusal {
  source: string;
  reason: string;
}

export interface CompileResult {
  status: "compiled" | "needs_clarification" | "refused";
  /** `PolicyCompiler.id` — which compiler proposed this. */
  compiler: string;
  /** Present only when `status` is `compiled`. */
  rubric: Rubric | null;
  /** The commitment the registry stores; `null` unless compiled. */
  policyHash: Hex | null;
  /** The exact bytes hashed, so a reader can recompute the hash without trusting this service. */
  rubricPreimage: string | null;
  clauses: RubricClause[];
  provenance: ClauseProvenance[];
  clarify: Clarification[];
  refused: Refusal[];
  /** Agreement sentences no clause covers. Reported, not refused: not every sentence is a check. */
  uncovered: string[];
}

/** A sentence with its offset in the agreement, so provenance can point at the exact words. */
export interface Sentence {
  text: string;
  offset: number;
}

/**
 * Sentence splitting that keeps the boundaries the parties wrote.
 *
 * A terminator ends a sentence only when it is followed by whitespace and then something that can
 * start one, or by the end of the text. That single rule is what keeps `v1.4.0`, `handover.md` and
 * `90.5` inside their sentences — splitting them would mean quoting half a sentence as provenance,
 * and a clause grounded in half a sentence is not grounded at all.
 */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const boundary = /[.!?]+(?=\s+[A-Z0-9"“(\[]|\s*$)/g;
  let start = 0;
  const push = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    out.push({ text: trimmed, offset: from + raw.indexOf(trimmed) });
  };
  for (const match of text.matchAll(boundary)) {
    const end = (match.index ?? 0) + match[0].length;
    const raw = text.slice(start, end);
    // A blank line is a hard boundary even when the punctuation did not look like one.
    const paragraphs = raw.split(/\n\s*\n/);
    if (paragraphs.length > 1) {
      let cursor = start;
      for (const paragraph of paragraphs) {
        push(cursor, cursor + paragraph.length);
        cursor += paragraph.length;
      }
      start = end;
      continue;
    }
    push(start, end);
    start = end;
  }
  if (start < text.length) push(start, text.length);
  return out;
}

/** Collapses runs of whitespace so a compiler's re-quoted sentence still matches the original. */
function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Resolves a claimed source sentence to the agreement's own sentence, or `null` if it is not one. */
function groundSource(claimed: string, sentences: Sentence[]): { sentence: Sentence; index: number } | null {
  const target = normalise(claimed);
  if (target.length === 0) return null;
  for (let index = 0; index < sentences.length; index++) {
    const candidate = sentences[index] as Sentence;
    if (normalise(candidate.text) === target) return { sentence: candidate, index };
  }
  return null;
}

/** Narrows an unvalidated predicate object; unknown operators are refused by `validateRubric`. */
function asPredicate(value: unknown): Predicate | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.path !== "string" || !record.path) return null;
  if (typeof record.op !== "string" || !(PREDICATE_OPS as readonly string[]).includes(record.op)) return null;
  const predicate: Predicate = { path: record.path, op: record.op as Predicate["op"] };
  const expected = record.value;
  if (
    typeof expected === "string" ||
    typeof expected === "number" ||
    typeof expected === "boolean" ||
    expected === null
  ) {
    predicate.value = expected;
  }
  return predicate;
}

/** Validates one raw clause against a grounded sentence. Returns the problem, or the clause. */
function buildClause(raw: RawClause, id: string, grounded: Sentence): { clause: RubricClause } | { reason: string } {
  const evidence: RequiredEvidence = {
    fileTypes: Array.isArray(raw.evidence?.fileTypes) ? raw.evidence.fileTypes.map((t) => String(t).toLowerCase()) : [],
    eventTypes: Array.isArray(raw.evidence?.eventTypes) ? raw.evidence.eventTypes.map((t) => String(t)) : [],
  };
  const check = raw.check ?? {};
  const base = { id, source: grounded.text, threshold: raw.threshold ?? 1, evidence };

  switch (raw.kind) {
    case "mechanical": {
      const predicate = asPredicate(check.predicate);
      if (!predicate) return { reason: "a mechanical clause needs a predicate with a path and a known operator" };
      return { clause: { ...base, kind: "mechanical", check: { predicate } } };
    }
    case "sourced": {
      if (typeof check.eventType !== "string" || !check.eventType) {
        return { reason: "a sourced clause needs an eventType" };
      }
      if (typeof check.sourceId !== "string" || !check.sourceId) {
        return { reason: "a sourced clause needs an authoritative sourceId" };
      }
      const asserted = Array.isArray(check.assert) ? check.assert.map(asPredicate) : [];
      if (asserted.some((predicate) => predicate === null)) {
        return { reason: "a sourced clause's assertions must all be valid predicates" };
      }
      return {
        clause: {
          ...base,
          kind: "sourced",
          check: { eventType: check.eventType, sourceId: check.sourceId, assert: asserted as Predicate[] },
        },
      };
    }
    case "judgement": {
      const risks = Array.isArray(check.risks) ? check.risks.map((r) => String(r)) : [];
      if (typeof check.question !== "string" || !check.question) {
        return { reason: "a judgement clause needs a question" };
      }
      if (typeof check.bar !== "string" || !check.bar) return { reason: "a judgement clause needs an acceptance bar" };
      if (risks.length === 0) return { reason: "a judgement clause must name at least one risk" };
      return {
        clause: {
          ...base,
          threshold: risks.length,
          kind: "judgement",
          check: { question: check.question, bar: check.bar, risks },
        },
      };
    }
    case "acceptance":
      return {
        clause: {
          ...base,
          kind: "acceptance",
          check: { by: typeof check.by === "string" && check.by ? check.by : "client" },
        },
      };
    default:
      return { reason: `unknown clause kind "${raw.kind}"` };
  }
}

/**
 * The gate. A compiler proposes; this decides. Deterministic in its inputs, so two runs of the same
 * compiler over the same agreement produce the same rubric and the same hash.
 */
export async function compileAgreement(input: CompileInput, compiler: PolicyCompiler): Promise<CompileResult> {
  const agreement = String(input.agreement ?? "");
  const sentences = splitSentences(agreement);
  if (sentences.length === 0) {
    return {
      status: "refused",
      compiler: compiler.id,
      rubric: null,
      policyHash: null,
      rubricPreimage: null,
      clauses: [],
      provenance: [],
      clarify: [],
      refused: [{ source: "", reason: "the agreement text is empty" }],
      uncovered: [],
    };
  }

  const proposal = await compiler.propose(input);
  const refused: Refusal[] = [];
  const clauses: RubricClause[] = [];
  const provenance: ClauseProvenance[] = [];
  const covered = new Set<number>();

  proposal.clauses.forEach((raw, index) => {
    const grounded = groundSource(String(raw.source ?? ""), sentences);
    if (!grounded) {
      refused.push({
        source: String(raw.source ?? ""),
        reason: "not a sentence of the agreement: a clause must quote the prose it came from",
      });
      return;
    }
    const built = buildClause(raw, `c${clauses.length + 1}`, grounded.sentence);
    if ("reason" in built) {
      refused.push({ source: grounded.sentence.text, reason: built.reason });
      return;
    }
    clauses.push(built.clause);
    provenance.push({
      clauseId: built.clause.id,
      source: grounded.sentence.text,
      sentenceIndex: grounded.index,
      offset: grounded.sentence.offset,
    });
    covered.add(grounded.index);
  });

  const clarify: Clarification[] = [];
  for (const item of proposal.clarify) {
    const grounded = groundSource(String(item.sentence ?? ""), sentences);
    if (!grounded || !item.question) continue;
    clarify.push({
      question: String(item.question),
      sentence: grounded.sentence.text,
      ...(Array.isArray(item.options) && item.options.length > 0 ? { options: item.options.map(String) } : {}),
    });
    covered.add(grounded.index);
  }

  const uncovered = sentences.filter((_, index) => !covered.has(index)).map((s) => s.text);

  const rubric: Rubric = { version: 1, clauses };
  const problems = clauses.length > 0 ? validateRubric(rubric) : [];

  const refuseWith = (extra: Refusal[]): CompileResult => ({
    status: "refused",
    compiler: compiler.id,
    rubric: null,
    policyHash: null,
    rubricPreimage: null,
    clauses,
    provenance,
    clarify,
    refused: [...refused, ...extra],
    uncovered,
  });

  // A compiler that invented a sentence, or produced a clause the taxonomy cannot hold, has shown
  // it cannot be trusted with this agreement. The whole run is refused, not repaired: a rubric that
  // silently drops an obligation settles a smaller agreement than the parties made.
  if (refused.length > 0) return refuseWith([]);
  if (problems.length > 0) return refuseWith(problems.map((reason) => ({ source: "", reason })));

  // Ambiguity is a question for the parties, not a refusal: they can answer it and recompile.
  if (clarify.length > 0) {
    return {
      status: "needs_clarification",
      compiler: compiler.id,
      rubric: null,
      policyHash: null,
      rubricPreimage: null,
      clauses,
      provenance,
      clarify,
      refused: [],
      uncovered,
    };
  }

  if (clauses.length === 0) {
    return refuseWith([{ source: "", reason: "the compiler did not propose a clause for any sentence" }]);
  }

  return {
    status: "compiled",
    compiler: compiler.id,
    rubric,
    policyHash: rubricHash(rubric),
    rubricPreimage: rubricPreimage(rubric),
    clauses,
    provenance,
    clarify: [],
    refused: [],
    uncovered,
  };
}
