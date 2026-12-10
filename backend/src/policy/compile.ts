/**
 * Compiling an agreement's prose into a rubric.
 *
 * ## What is trusted here, and what is not
 *
 * A compiler — a language model or the deterministic stub in this file — only ever produces a
 * *proposal*. Every proposal then passes a gate that this file owns and the compiler cannot reach:
 *
 *   1. **Schema.** The proposal must be the shape `schema.ts` declares: known kinds, an id, the
 *      exact source sentence, a threshold the kind can settle, evidence the manifest can supply,
 *      and a check whose paths name values the evidence actually carries.
 *   2. **Grounding.** A clause's `source` must be a verbatim sentence of the agreement. A proposal
 *      that cites a sentence the parties never wrote is refused, not repaired. This is what stops a
 *      model from inventing an obligation and calling it agreed.
 *   3. **Ambiguity.** A sentence that cannot be turned into a check without guessing produces a
 *      clarification question instead of a clause. The question must quote the phrase that caused
 *      it. The parties answer it before signing.
 *
 * A rubric is therefore all-or-nothing: if any clause is refused or any sentence is ambiguous, no
 * rubric is emitted and no policy hash is returned. A rubric missing a clause its agreement contains
 * is worse than no rubric, because it would settle a stage against a smaller agreement than the
 * parties made.
 *
 * The output hash is `rubricHash` from `@mainspring/shared` — the same value the registry stores as
 * `policyHash`, so `assertRubricMatches` can later prove the rubric that settled is the rubric signed.
 */
import {
  type Hex,
  type RequiredEvidence,
  type Rubric,
  type RubricClause,
  rubricHash,
  rubricPreimage,
  validateRubric,
} from "@mainspring/shared";
import { clarifyProblems, clauseProblems, toRubricClause } from "./schema.ts";
import { type Sentence, groundSource, normalise, splitSentences } from "./text.ts";

export { splitSentences } from "./text.ts";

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
  /** Stable within a rubric. The gate refuses a duplicate or a malformed id rather than renumbering. */
  id?: string;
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
  /** The exact words in that sentence that admit more than one reading. */
  phrase: string;
  question: string;
  options?: string[];
}

export interface CompilerProposal {
  clauses: RawClause[];
  clarify: RawClarification[];
  /** Any prose the compiler could not turn into a clause and did not ask about. */
  unanswered?: string[];
  /**
   * Defects the compiler could not repair. A proposal carrying these is refused whole: the gate
   * never repairs a compiler's output on its behalf.
   */
  errors?: string[];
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
  /** The sentence the question is about, exactly as the agreement wrote it. */
  sentence: string;
  /** The words in that sentence that caused the ambiguity. */
  phrase: string;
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

/** A refusal in the same shape as a compile, so a failure is never an exception a caller must guess. */
export function refusedCompile(compiler: string, reason: string): CompileResult {
  return {
    status: "refused",
    compiler,
    rubric: null,
    policyHash: null,
    rubricPreimage: null,
    clauses: [],
    provenance: [],
    clarify: [],
    refused: [{ source: "", reason }],
    uncovered: [],
  };
}

/**
 * The gate. A compiler proposes; this decides. Deterministic in its inputs, so two runs of the same
 * compiler over the same agreement produce the same rubric and the same hash.
 */
export async function compileAgreement(input: CompileInput, compiler: PolicyCompiler): Promise<CompileResult> {
  const agreement = String(input.agreement ?? "");
  const sentences = splitSentences(agreement);
  if (sentences.length === 0) return refusedCompile(compiler.id, "the agreement text is empty");

  const proposal = await compiler.propose(input);
  if (Array.isArray(proposal.errors) && proposal.errors.length > 0) {
    return refusedCompile(compiler.id, `the compiler returned an invalid proposal: ${proposal.errors.join("; ")}`);
  }

  const refused: Refusal[] = [];
  const clauses: RubricClause[] = [];
  const provenance: ClauseProvenance[] = [];
  const covered = new Set<number>();
  const seenIds = new Set<string>();

  const rawClauses = Array.isArray(proposal.clauses) ? proposal.clauses : [];
  rawClauses.forEach((raw, index) => {
    const label = `clause ${index + 1}`;
    const problems = clauseProblems(raw, sentences, label);
    if (problems.length > 0) {
      refused.push({ source: String(raw?.source ?? ""), reason: problems.join("; ") });
      return;
    }
    // A compiler may name its clauses; one that does not gets the canonical id for its position.
    const id = typeof raw.id === "string" ? raw.id : `c${index + 1}`;
    if (seenIds.has(id)) {
      refused.push({ source: String(raw.source), reason: `duplicate clause id ${id}` });
      return;
    }
    seenIds.add(id);
    const clause = toRubricClause({ ...raw, id }, sentences);
    const grounded = groundSource(clause.source, sentences);
    if (!grounded) {
      // Unreachable after `clauseProblems`, kept because provenance must never point at nothing.
      refused.push({ source: clause.source, reason: "the clause source is not a sentence of the agreement" });
      return;
    }
    clauses.push(clause);
    provenance.push({
      clauseId: clause.id,
      source: clause.source,
      sentenceIndex: grounded.index,
      offset: grounded.sentence.offset,
    });
    covered.add(grounded.index);
  });

  const clarify: Clarification[] = [];
  const rawClarify = Array.isArray(proposal.clarify) ? proposal.clarify : [];
  rawClarify.forEach((item, index) => {
    const problems = clarifyProblems(item, sentences, `clarify ${index + 1}`);
    if (problems.length > 0) {
      refused.push({ source: String(item?.sentence ?? ""), reason: problems.join("; ") });
      return;
    }
    const grounded = groundSource(String(item.sentence), sentences) as { sentence: Sentence; index: number };
    clarify.push({
      question: String(item.question),
      sentence: grounded.sentence.text,
      phrase: normalise(String(item.phrase)),
      ...(Array.isArray(item.options) && item.options.length > 0 ? { options: item.options.map(String) } : {}),
    });
    covered.add(grounded.index);
  });

  const uncovered = sentences.filter((_, index) => !covered.has(index)).map((sentence) => sentence.text);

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

  // A compiler that invented a sentence, produced a clause the taxonomy cannot hold, or asked a
  // question about words the agreement never wrote has shown it cannot be trusted with this
  // agreement. The whole run is refused, not repaired.
  if (refused.length > 0) return refuseWith([]);
  if (problems.length > 0) return refuseWith(problems.map((reason) => ({ source: "", reason })));

  // Ambiguity is a question for the parties, not a refusal: they can answer it and recompile. A
  // rubric with an open question is never signable, so it carries no hash.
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
