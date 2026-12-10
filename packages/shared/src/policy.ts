/**
 * The policy rubric — an agreement's prose, compiled into clauses a machine can check.
 *
 * ## Why this exists
 *
 * Before this module the policy was one hardcoded rule. A settlement could only be explained by
 * pointing at the code that ran it, and prose an agent wrote could not be settled at all. A rubric
 * fixes that: each clause names the sentence of the agreement it came from, so a verdict can be
 * read back to the words the parties signed.
 *
 * ## The one rule that matters
 *
 * **The model proposes; the parties agree; the chain freezes; the verifier executes.** Nothing in
 * this module calls a model. Compiling is a separate, permissive step (it may be wrong, and the
 * parties answer clarifications before signing). Evaluating is this module, and it is a pure
 * function of (rubric, evidence, sourced events) — the same inputs give the same verdicts, always.
 *
 * `rubricHash` is the commitment the registry already stores as `policyHash`. Because the hash is
 * over canonical JSON, a rubric edited after signing hashes differently and `assertRubricMatches`
 * refuses it. That is the property the dispute window rests on.
 *
 * ## Clause taxonomy
 *
 * | kind         | settles by                                | who decides            |
 * | ------------ | ----------------------------------------- | ---------------------- |
 * | `mechanical` | one predicate over a named manifest value | arithmetic             |
 * | `sourced`    | a verified external event asserting a fact | the event's signature |
 * | `judgement`  | a verbatim quote per named risk           | the cited passage      |
 * | `acceptance` | the parties' own sign-off                 | the parties            |
 *
 * A `judgement` clause is the only one whose *substance* is arguable; its *shape* is not. The
 * rubric names the question, the bar and the risks before work begins; at settlement a quote is
 * either present in the evidence or it is not. See docs/POLICY.md for the honest limits.
 */
import { keccak256, toBytes } from "viem";
import { canonicalJson } from "./envelope.ts";
import type { Hex } from "./types.ts";

/** Domain separation: a rubric hash can never collide with an event id or another hash. */
export const POLICY_RUBRIC_DOMAIN = "ReactiveEventProtocol/policy-rubric/v1";
export const POLICY_RUBRIC_VERSION = 1 as const;

export const CLAUSE_KINDS = ["mechanical", "sourced", "judgement", "acceptance"] as const;
export type ClauseKind = (typeof CLAUSE_KINDS)[number];

/** The operators a predicate may use. Deliberately small: a rubric is not a programming language. */
export const PREDICATE_OPS = ["<", "<=", "==", "!=", ">=", ">", "includes", "exists", "not-empty"] as const;
export type PredicateOp = (typeof PREDICATE_OPS)[number];

export type PredicateValue = string | number | boolean | null;

/** One comparison against a named value read from the evidence. */
export interface Predicate {
  /** Dotted path into the evidence, e.g. `metrics.testsPassing` or `deliverables.0`. */
  path: string;
  op: PredicateOp;
  /** Absent for the unary operators `exists` and `not-empty`. */
  value?: PredicateValue;
}

/** A passed/failed comparison with both sides shown, so a verdict can be audited without rerunning it. */
export interface PredicateResult extends Predicate {
  /** The value found at `path`, exactly as it appeared. Arrays and objects are shown as-is. */
  actual: unknown;
  ok: boolean;
}

export interface RequiredEvidence {
  /** Lower-case file extensions the evidence must include, e.g. `["pdf", "md"]`. Empty means none. */
  fileTypes: string[];
  /** External event types the stage must deliver, e.g. `["release.published"]`. Empty means none. */
  eventTypes: string[];
}

interface ClauseBase {
  /** Stable within a rubric (`c1`, `c2`, …). Order is the rubric's order and is hashed. */
  id: string;
  /** The sentence of the agreement this clause was compiled from, verbatim. Provenance, not decoration. */
  source: string;
  /**
   * How many of the clause's named obligations must be met for it to pass. The obligations are the
   * ones its `check` enumerates: one predicate (mechanical), one verified event (sourced), one per
   * named risk (judgement), one acceptance record (acceptance).
   */
  threshold: number;
  evidence: RequiredEvidence;
}

/** `mechanical`: arithmetic over a value the manifest names. */
export interface MechanicalCheck {
  predicate: Predicate;
}
/** `sourced`: an external event from an authoritative producer, whose proof must verify first. */
export interface SourcedCheck {
  /** The event type the producer emits, e.g. `release.published`. Matched exactly. */
  eventType: string;
  /** The authoritative producer, e.g. `github:etvjay/mainspring`. An event from anyone else cannot satisfy it. */
  sourceId: string;
  /** Predicates over the event's claims. All must hold on the same event. */
  assert: Predicate[];
}
/** `judgement`: the question the evidence must answer, the bar it is held to, and the risks it must cover. */
export interface JudgementCheck {
  question: string;
  /** The acceptance bar in the parties' own words. Shown in every verdict; never machine-decided. */
  bar: string;
  /** Named risks the evidence must address. One verbatim quote is required per risk. */
  risks: string[];
}
/** `acceptance`: nothing to check. The parties' acceptance is the verdict. */
export interface AcceptanceCheck {
  /** Who must accept, e.g. `"client"`. */
  by: string;
}

export type MechanicalClause = ClauseBase & { kind: "mechanical"; check: MechanicalCheck };
export type SourcedClause = ClauseBase & { kind: "sourced"; check: SourcedCheck };
export type JudgementClause = ClauseBase & { kind: "judgement"; check: JudgementCheck };
export type AcceptanceClause = ClauseBase & { kind: "acceptance"; check: AcceptanceCheck };
export type RubricClause = MechanicalClause | SourcedClause | JudgementClause | AcceptanceClause;

export interface Rubric {
  version: typeof POLICY_RUBRIC_VERSION;
  /** Order is meaningful and is part of the hash. */
  clauses: RubricClause[];
}

// ---------------------------------------------------------------------------------------------
// canonical form and hash
// ---------------------------------------------------------------------------------------------

/**
 * The exact object that is hashed. Every field is written explicitly so a caller cannot smuggle an
 * extra key into the commitment: two rubrics that differ only in unhashed fields are the same rubric.
 */
function canonicalClause(clause: RubricClause): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: clause.id,
    source: clause.source,
    kind: clause.kind,
    threshold: clause.threshold,
    evidence: { fileTypes: [...clause.evidence.fileTypes], eventTypes: [...clause.evidence.eventTypes] },
  };
  switch (clause.kind) {
    case "mechanical":
      base.check = { predicate: predicateFields(clause.check.predicate) };
      return base;
    case "sourced":
      base.check = {
        eventType: clause.check.eventType,
        sourceId: clause.check.sourceId,
        assert: clause.check.assert.map(predicateFields),
      };
      return base;
    case "judgement":
      base.check = { question: clause.check.question, bar: clause.check.bar, risks: [...clause.check.risks] };
      return base;
    case "acceptance":
      base.check = { by: clause.check.by };
      return base;
  }
}

/** Absent `value` is dropped rather than written as null, so `{exists}` has one canonical form. */
function predicateFields(predicate: Predicate): Record<string, unknown> {
  const out: Record<string, unknown> = { path: predicate.path, op: predicate.op };
  if (predicate.value !== undefined) out.value = predicate.value;
  return out;
}

/** The canonical preimage, exported so a third party can print it and diff against their own. */
export function rubricPreimage(rubric: Rubric): string {
  return canonicalJson({
    domain: POLICY_RUBRIC_DOMAIN,
    version: rubric.version,
    clauses: rubric.clauses.map(canonicalClause),
  });
}

/**
 * The rubric's commitment. This is the value that goes into the registry as `policyHash`: a
 * verifier that recomputes this from the rubric it holds proves it evaluated the rubric the
 * parties signed.
 */
export function rubricHash(rubric: Rubric): Hex {
  return keccak256(toBytes(rubricPreimage(rubric)));
}

/** Refuses a rubric that no longer hashes to the commitment the chain holds. */
export function assertRubricMatches(rubric: Rubric, expectedHash: Hex): Hex {
  const actual = rubricHash(rubric);
  if (actual.toLowerCase() !== expectedHash.toLowerCase()) {
    throw new PolicyHashMismatchError(expectedHash, actual);
  }
  return actual;
}

export class PolicyHashMismatchError extends Error {
  readonly expected: Hex;
  readonly actual: Hex;
  constructor(expected: Hex, actual: Hex) {
    super(`rubric hash ${actual} does not match the signed policy hash ${expected}`);
    this.name = "PolicyHashMismatchError";
    this.expected = expected;
    this.actual = actual;
  }
}

// ---------------------------------------------------------------------------------------------
// validation — a rubric that fails these is never evaluated
// ---------------------------------------------------------------------------------------------

/**
 * Structural problems with a rubric. Evaluated clauses additionally validate at check time; this
 * catches a rubric that is malformed before anything touches evidence.
 */
export function validateRubric(rubric: Rubric): string[] {
  const problems: string[] = [];
  if (rubric.version !== POLICY_RUBRIC_VERSION)
    problems.push(`version ${rubric.version} is not ${POLICY_RUBRIC_VERSION}`);
  if (!Array.isArray(rubric.clauses) || rubric.clauses.length === 0) {
    problems.push("a rubric needs at least one clause");
    return problems;
  }
  const seen = new Set<string>();
  rubric.clauses.forEach((clause, index) => {
    const where = `clause ${index}`;
    if (!clause.id) problems.push(`${where}: missing id`);
    else if (seen.has(clause.id)) problems.push(`${where}: duplicate id ${clause.id}`);
    else seen.add(clause.id);
    if (!clause.source || clause.source.trim().length === 0) problems.push(`${where}: missing source sentence`);
    if (!CLAUSE_KINDS.includes(clause.kind)) problems.push(`${where}: unknown kind ${String(clause.kind)}`);
    if (!Number.isInteger(clause.threshold) || clause.threshold < 1) {
      problems.push(`${where}: threshold must be a positive integer`);
    }
    if (!clause.evidence || !Array.isArray(clause.evidence.fileTypes) || !Array.isArray(clause.evidence.eventTypes)) {
      problems.push(`${where}: evidence must name fileTypes and eventTypes arrays`);
    }
    switch (clause.kind) {
      case "mechanical":
        problems.push(...validatePredicates(where, [clause.check.predicate]));
        break;
      case "sourced":
        if (!clause.check.eventType) problems.push(`${where}: sourced clause needs an eventType`);
        if (!clause.check.sourceId) problems.push(`${where}: sourced clause needs an authoritative sourceId`);
        problems.push(...validatePredicates(where, clause.check.assert));
        break;
      case "judgement":
        if (!clause.check.question) problems.push(`${where}: judgement clause needs a question`);
        if (!clause.check.bar) problems.push(`${where}: judgement clause needs an acceptance bar`);
        if (!Array.isArray(clause.check.risks) || clause.check.risks.length === 0) {
          problems.push(`${where}: judgement clause must name at least one risk`);
        } else if (clause.threshold !== clause.check.risks.length) {
          problems.push(`${where}: a judgement clause's threshold must equal its risk count`);
        }
        break;
      case "acceptance":
        if (!clause.check.by) problems.push(`${where}: acceptance clause needs an accepting party`);
        break;
    }
  });
  return problems;
}

function validatePredicates(where: string, predicates: Predicate[]): string[] {
  const problems: string[] = [];
  for (const predicate of predicates) {
    if (!predicate.path) problems.push(`${where}: predicate needs a path`);
    if (!PREDICATE_OPS.includes(predicate.op)) problems.push(`${where}: unknown operator ${String(predicate.op)}`);
    const unary = predicate.op === "exists" || predicate.op === "not-empty";
    if (!unary && predicate.value === undefined) problems.push(`${where}: ${predicate.op} needs a value`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// a predicate, evaluated the one way it is ever evaluated
// ---------------------------------------------------------------------------------------------

/** Reads a dotted path. A missing key is `undefined`, never a thrown error: absent evidence fails closed. */
export function readValue(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (Array.isArray(acc)) return acc[Number(key)];
    if (typeof acc !== "object") return undefined;
    return (acc as Record<string, unknown>)[key];
  }, source);
}

/**
 * One comparison. An unknown operator, a missing value or a type the operator cannot read is a
 * failure, never an exception: a rubric the verifier cannot evaluate must not settle a stage.
 */
export function evaluatePredicate(predicate: Predicate, source: unknown): PredicateResult {
  const actual = readValue(source, predicate.path);
  let ok = false;
  switch (predicate.op) {
    case "exists":
      ok = actual !== undefined && actual !== null;
      break;
    case "not-empty":
      ok = Array.isArray(actual)
        ? actual.length > 0
        : typeof actual === "string"
          ? actual.trim().length > 0
          : actual !== undefined && actual !== null && actual !== false;
      break;
    case "includes":
      ok = Array.isArray(actual)
        ? actual.includes(predicate.value)
        : typeof actual === "string" && actual.includes(String(predicate.value ?? ""));
      break;
    case "==":
      ok = actual === predicate.value;
      break;
    case "!=":
      ok = actual !== predicate.value;
      break;
    case "<":
    case "<=":
    case ">":
    case ">=": {
      const left = typeof actual === "number" ? actual : Number(actual);
      const right = typeof predicate.value === "number" ? predicate.value : Number(predicate.value);
      if (!Number.isFinite(left) || !Number.isFinite(right)) return { ...predicate, actual, ok: false };
      if (predicate.op === "<") ok = left < right;
      else if (predicate.op === "<=") ok = left <= right;
      else if (predicate.op === ">") ok = left > right;
      else ok = left >= right;
      break;
    }
  }
  return { ...predicate, actual, ok };
}

// ---------------------------------------------------------------------------------------------
// sourced events — an external fact the verifier can check without trusting the payee
// ---------------------------------------------------------------------------------------------

/**
 * An envelope for a fact the protocol did not produce: a release, a workflow run, an invoice
 * paid somewhere else. It uses the protocol envelope's vocabulary (`sourceKind`, `sourceId`,
 * `sourceProof`) and its canonical-JSON discipline, but its `eventType` is a producer vocabulary
 * (e.g. `release.published`) because the nine protocol types are frozen to chain facts.
 *
 * The verifier re-derives `eventCommitment` and checks `sourceProof` before a claim can satisfy a
 * clause, so a claimant cannot edit a claim after the producer signed it.
 */
export const SOURCED_ENVELOPE_VERSION = 1 as const;
export const SOURCED_EVENT_COMMITMENT_DOMAIN = "ReactiveEventProtocol/sourced-event/v1";

export interface SourcedEnvelope {
  version: typeof SOURCED_ENVELOPE_VERSION;
  /** Lower-case, matching the protocol envelope's vocabulary. */
  sourceKind: "webhook";
  /** The authoritative producer, e.g. `github:etvjay/mainspring`. */
  sourceId: string;
  /** The producer's event name, e.g. `release.published`. */
  eventType: string;
  /** ISO-8601 UTC at the producer. */
  occurredAt: string;
  /** The facts the producer asserts. A clause's predicates are evaluated against this object. */
  claims: Record<string, PredicateValue>;
  /** `hmac-sha256:<hex>` over the commitment, by the producer's registered secret. */
  sourceProof: string;
  /** Keccak of the canonical identity and claims; recomputed by the verifier. */
  eventCommitment: Hex;
}

/** The canonical preimage of a sourced event's commitment: identity plus claims, never the proof. */
export function sourcedEnvelopePreimage(envelope: Omit<SourcedEnvelope, "sourceProof" | "eventCommitment">): string {
  return canonicalJson({
    domain: SOURCED_EVENT_COMMITMENT_DOMAIN,
    version: envelope.version,
    sourceKind: envelope.sourceKind,
    sourceId: envelope.sourceId,
    eventType: envelope.eventType,
    occurredAt: envelope.occurredAt,
    claims: envelope.claims,
  });
}

export function sourcedEnvelopeCommitment(envelope: Omit<SourcedEnvelope, "sourceProof" | "eventCommitment">): Hex {
  return keccak256(toBytes(sourcedEnvelopePreimage(envelope)));
}

// ---------------------------------------------------------------------------------------------
// verdicts
// ---------------------------------------------------------------------------------------------

export type ClauseVerdictCode = "PASS" | "FAIL";

/**
 * A citation as it arrives in evidence: the risk it answers, a quote, and where in the evidence the
 * quote is claimed to live (`deliverables[0]`, `notes`). The verifier re-finds the quote at that
 * location, so a declaration is a claim to be checked, never a fact to be believed.
 */
export interface DeclaredCitation {
  risk: string;
  quote: string;
  location: string;
}

export interface Citation {
  /** The named risk this quote answers, exactly as the rubric names it. */
  risk: string;
  /** The quote, verbatim. */
  quote: string;
  /** Where it was found: `deliverables[1]#0-84` — a location a reader can jump to. */
  location: string;
}

export interface ClauseVerdict {
  clauseId: string;
  kind: ClauseKind;
  verdict: ClauseVerdictCode;
  /** Obligations met, of `threshold`. */
  met: number;
  threshold: number;
  reason: string;
  /** `mechanical` and `sourced`: every comparison, with both sides. */
  predicates?: PredicateResult[];
  /** `judgement`: one quote per risk. A risk with no verbatim quote fails the clause. */
  citations?: Citation[];
  /** `judgement`: the risks that produced no quote. Empty on a pass. */
  unaddressedRisks?: string[];
}

/**
 * The sealed verdict document. The chain carries one attestation signature; this is the detail it
 * commits to. Its hash is derived from its own fields only, so a reader can recompute it.
 */
export interface VerdictDocument {
  schemaVersion: 1;
  agreementId: Hex;
  milestoneId: number;
  /** The commitment the registry holds; identical to `rubricHash` for a rubric agreement. */
  policyHash: Hex;
  rubricHash: Hex;
  /** Identifier of the model (or deterministic stub) whose output shaped any judgement citation. */
  model: string;
  evaluatedAt: string;
  approved: boolean;
  clauses: ClauseVerdict[];
}

export const VERDICT_DOCUMENT_DOMAIN = "ReactiveEventProtocol/verdict-document/v1";

export function verdictDocumentHash(document: VerdictDocument): Hex {
  return keccak256(toBytes(canonicalJson({ domain: VERDICT_DOCUMENT_DOMAIN, ...document })));
}
