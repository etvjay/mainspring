/**
 * The proposal schema, enforced in code.
 *
 * A compiler returns JSON for a rubric. This module decides whether that JSON is a *proposal* at
 * all, before any clause is built or hashed. Everything here is a refusal: an unknown kind, a
 * missing source, a source that is not a verbatim sentence, a threshold outside what the kind can
 * settle, a check that reads a value the evidence manifest cannot supply, or wording that hides who
 * acts. Nothing is repaired by guessing, because a guessed repair would become a signed obligation.
 *
 * The gate in `compile.ts` runs these same checks on *every* compiler, not only the model, so the
 * deterministic stub and a live model are held to one schema.
 */
import {
  CLAUSE_KINDS,
  PREDICATE_OPS,
  type Predicate,
  type RequiredEvidence,
  type RubricClause,
} from "@mainspring/shared";
import type { CompilerProposal, RawClarification, RawClause } from "./compile.ts";
import { type Sentence, normalise, splitSentences } from "./text.ts";
import { wordingProblems } from "./wording.ts";

/** A judgement clause's risk list is the clause's obligations; it is bounded like any manifest. */
export const MAX_JUDGEMENT_RISKS = 12;

/** A clause id is stable within a rubric and appears in every verdict. */
export const CLAUSE_ID_PATTERN = /^c[1-9][0-9]*$/;

/**
 * The values a mechanical clause may read. The manifest is the evidence's declared shape, and a
 * rubric may only settle against a value that shape can carry. An unknown metric is a refusal, not
 * a silent failure at settlement.
 */
export const METRIC_FIELDS = ["testsPassing", "e2eTestsPassing", "coveragePercent", "reviewers", "pages"] as const;

/** Who may accept a stage. The acceptance record is keyed by this name. */
export const ACCEPTING_PARTIES = ["client", "payee"] as const;

const MANIFEST_ROOTS = new Set([
  "version",
  "agreementId",
  "milestoneId",
  "submittedBy",
  "submittedAt",
  "deliverables",
  "metrics",
  "attachments",
  "citations",
  "sourcedEvents",
]);

const CLAUSE_KEYS = new Set(["id", "source", "kind", "threshold", "evidence", "check"]);
const EVIDENCE_KEYS = new Set(["fileTypes", "eventTypes"]);
const CLARIFY_KEYS = new Set(["sentence", "phrase", "question", "options"]);

type Record_ = Record<string, unknown>;

function isObject(value: unknown): value is Record_ {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unknownKeys(record: Record_, allowed: Set<string>, label: string): string[] {
  const extra = Object.keys(record).filter((key) => !allowed.has(key));
  return extra.length > 0 ? [`${label}: unknown field(s) ${extra.join(", ")}`] : [];
}

/** Matches an identifier path; a predicate may not be a query language. */
function isIdentifier(part: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(part);
}

/** Why a predicate cannot read the manifest, or `null` when it can. */
export function manifestPathProblem(path: string): string | null {
  const segments = path.split(".");
  const wellFormed = segments.every((part) => isIdentifier(part) || /^\d+$/.test(part));
  if (!wellFormed) return `"${path}" is not a dotted path`;
  const root = segments[0] as string;
  if (!MANIFEST_ROOTS.has(root)) return `the evidence manifest has no value at "${path}"`;
  if (root === "metrics") {
    const field = segments[1];
    if (segments.length !== 2 || !field || !(METRIC_FIELDS as readonly string[]).includes(field)) {
      return `the evidence manifest has no metric "${path}"; known metrics: ${METRIC_FIELDS.join(", ")}`;
    }
  }
  return null;
}

/** Why a sourced assertion cannot read the event's claims, or `null` when it can. */
export function claimPathProblem(path: string): string | null {
  if (!isIdentifier(path)) {
    return `a sourced assertion path must be one claim name like "repository", not "${path}"`;
  }
  return null;
}

/** Operator and value must match: a string cannot be greater than a number. */
function predicateProblem(predicate: unknown, pathProblem: (path: string) => string | null): string | null {
  if (!isObject(predicate)) return "a predicate must be an object with a path and an operator";
  const extra = Object.keys(predicate).filter((key) => !["path", "op", "value"].includes(key));
  if (extra.length > 0) return `a predicate has unknown field(s) ${extra.join(", ")}`;
  const path = predicate.path;
  const op = predicate.op;
  if (typeof path !== "string" || !path) return "a predicate needs a path";
  if (typeof op !== "string" || !(PREDICATE_OPS as readonly string[]).includes(op)) {
    return `unknown predicate operator ${String(op)}`;
  }
  const unmatched = pathProblem(path);
  if (unmatched) return unmatched;

  const value = predicate.value;
  const unary = op === "exists" || op === "not-empty";
  if (unary) return value === undefined ? null : `operator ${op} takes no value`;
  if (value === undefined) return `operator ${op} needs a value`;
  if (["<", "<=", ">", ">="].includes(op) && typeof value !== "number") {
    return `operator ${op} needs a numeric value`;
  }
  if (op === "includes" && typeof value !== "string") return "operator includes needs a string value";
  if (!["string", "number", "boolean"].includes(typeof value)) {
    return `operator ${op} needs a string, number or boolean value`;
  }
  return null;
}

function evidenceProblem(evidence: unknown, label: string): string | null {
  if (!isObject(evidence)) return `${label}: evidence must name fileTypes and eventTypes arrays`;
  const extra = unknownKeys(evidence, EVIDENCE_KEYS, label);
  if (extra.length > 0) return extra[0] as string;
  const fileTypes = evidence.fileTypes;
  const eventTypes = evidence.eventTypes;
  if (!Array.isArray(fileTypes) || !Array.isArray(eventTypes)) {
    return `${label}: evidence must name fileTypes and eventTypes arrays`;
  }
  for (const type of fileTypes) {
    if (typeof type !== "string" || !/^[a-z0-9]{1,12}$/.test(type)) {
      return `${label}: "${String(type)}" is not a lower-case file extension like md`;
    }
  }
  for (const type of eventTypes) {
    if (typeof type !== "string" || !/^[a-z0-9]+(\.[a-z0-9-]+)*$/.test(type)) {
      return `${label}: "${String(type)}" is not an event type like release.published`;
    }
  }
  return null;
}

/**
 * Every reason one clause is not a valid proposal. Empty means it can be built. Structural checks
 * come first, because a missing kind makes the per-kind checks meaningless.
 */
export function clauseProblems(raw: unknown, sentences: readonly Sentence[], label: string): string[] {
  if (!isObject(raw)) return [`${label}: a clause must be an object`];
  const problems: string[] = [...unknownKeys(raw, CLAUSE_KEYS, label)];

  const id = raw.id;
  // An absent id is assigned in proposal order by the gate. A present one must be canonical and
  // unique, because it appears in every verdict.
  if (id !== undefined && (typeof id !== "string" || !CLAUSE_ID_PATTERN.test(id))) {
    problems.push(`${label}: id must match c1, c2, ...`);
  }

  const source = raw.source;
  if (typeof source !== "string" || plainText(source).length === 0) {
    problems.push(`${label}: missing source sentence`);
  } else if (!groundedSentence(source, sentences)) {
    problems.push(`${label}: source is not a sentence of the agreement: "${clip(source)}"`);
  }

  const kind = raw.kind;
  if (typeof kind !== "string" || !(CLAUSE_KINDS as readonly string[]).includes(kind)) {
    problems.push(`${label}: unknown kind "${String(kind)}"`);
  }

  const threshold = raw.threshold;
  // Absent means the clause's own default: 1 obligation, or one per named risk for a judgement.
  if (threshold !== undefined && (!Number.isInteger(threshold) || (threshold as number) < 1)) {
    problems.push(`${label}: threshold must be a positive integer`);
  }

  if (raw.evidence !== undefined) {
    const evidenceIssue = evidenceProblem(raw.evidence, label);
    if (evidenceIssue) problems.push(evidenceIssue);
  }

  const check = raw.check;
  if (!isObject(check)) {
    problems.push(`${label}: missing check`);
    return problems;
  }

  switch (kind) {
    case "mechanical": {
      const extra = unknownKeys(check, new Set(["predicate"]), label);
      problems.push(...extra);
      const issue = predicateProblem(check.predicate, manifestPathProblem);
      if (issue) problems.push(`${label}: ${issue}`);
      if (typeof threshold === "number" && threshold !== 1) {
        problems.push(`${label}: threshold ${threshold} is outside 1 for a mechanical clause`);
      }
      break;
    }
    case "sourced": {
      const extra = unknownKeys(check, new Set(["eventType", "sourceId", "assert"]), label);
      problems.push(...extra);
      if (typeof check.eventType !== "string" || plainText(check.eventType).length === 0) {
        problems.push(`${label}: a sourced clause needs an eventType`);
      }
      if (typeof check.sourceId !== "string" || plainText(check.sourceId).length === 0) {
        problems.push(`${label}: a sourced clause needs an authoritative sourceId`);
      }
      if (!Array.isArray(check.assert) || check.assert.length === 0) {
        problems.push(`${label}: a sourced clause needs at least one assertion`);
      } else {
        check.assert.forEach((predicate, index) => {
          const issue = predicateProblem(predicate, claimPathProblem);
          if (issue) problems.push(`${label}: assertion ${index + 1}: ${issue}`);
        });
      }
      if (isObject(raw.evidence) && Array.isArray(raw.evidence.eventTypes)) {
        if (typeof check.eventType === "string" && !raw.evidence.eventTypes.includes(check.eventType)) {
          problems.push(`${label}: evidence must list the sourced event type ${check.eventType}`);
        }
      }
      if (typeof threshold === "number" && threshold !== 1) {
        problems.push(`${label}: threshold ${threshold} is outside 1 for a sourced clause`);
      }
      break;
    }
    case "judgement": {
      const extra = unknownKeys(check, new Set(["question", "bar", "risks"]), label);
      problems.push(...extra);
      if (typeof check.question !== "string" || plainText(check.question).length === 0) {
        problems.push(`${label}: a judgement clause needs a question`);
      } else {
        problems.push(...wordingProblems(check.question).map((issue) => `${label}: question uses ${issue}`));
      }
      if (typeof check.bar !== "string" || plainText(check.bar).length === 0) {
        problems.push(`${label}: a judgement clause needs an acceptance bar`);
      } else {
        problems.push(...wordingProblems(check.bar).map((issue) => `${label}: bar uses ${issue}`));
      }
      const risks = check.risks as unknown[] | undefined;
      if (!Array.isArray(risks) || risks.length === 0) {
        problems.push(`${label}: a judgement clause must name at least one risk`);
      } else if (risks.length > MAX_JUDGEMENT_RISKS) {
        problems.push(`${label}: ${risks.length} risks is more than the ${MAX_JUDGEMENT_RISKS} a rubric holds`);
      } else if (risks.some((risk) => typeof risk !== "string" || plainText(risk).length === 0)) {
        problems.push(`${label}: every risk must be a non-empty name`);
      } else if (new Set(risks.map((risk) => String(risk).trim().toLowerCase())).size !== risks.length) {
        problems.push(`${label}: risk names must be distinct`);
      } else if (typeof threshold === "number" && threshold !== risks.length) {
        problems.push(`${label}: threshold ${threshold} must equal the ${risks.length} named risks`);
      }
      break;
    }
    case "acceptance": {
      const extra = unknownKeys(check, new Set(["by"]), label);
      problems.push(...extra);
      if (typeof check.by !== "string" || !(ACCEPTING_PARTIES as readonly string[]).includes(check.by)) {
        problems.push(`${label}: acceptance must name one of ${ACCEPTING_PARTIES.join(", ")}`);
      }
      if (typeof threshold === "number" && threshold !== 1) {
        problems.push(`${label}: threshold ${threshold} is outside 1 for an acceptance clause`);
      }
      break;
    }
  }
  return problems;
}

/** Builds a rubric clause from a raw clause that passed `clauseProblems`. */
export function toRubricClause(raw: RawClause, sentences: readonly Sentence[]): RubricClause {
  const source = groundedSentence(raw.source, sentences) as string;
  const evidence: RequiredEvidence = {
    fileTypes: [...((raw.evidence?.fileTypes ?? []) as string[])],
    eventTypes: [...((raw.evidence?.eventTypes ?? []) as string[])],
  };
  const check = raw.check as Record<string, unknown>;
  const risks = Array.isArray(check.risks) ? check.risks : [];
  const threshold = raw.threshold ?? (raw.kind === "judgement" ? risks.length : 1);
  const base = { id: raw.id as string, source, threshold, evidence };
  switch (raw.kind) {
    case "mechanical":
      return {
        ...base,
        kind: "mechanical",
        check: { predicate: normalisePredicate((raw.check as { predicate: Predicate }).predicate) },
      };
    case "sourced":
      return {
        ...base,
        kind: "sourced",
        check: {
          eventType: String((raw.check as { eventType: string }).eventType),
          sourceId: String((raw.check as { sourceId: string }).sourceId),
          assert: ((raw.check as { assert: Predicate[] }).assert ?? []).map(normalisePredicate),
        },
      };
    case "judgement": {
      const check = raw.check as { question: string; bar: string; risks: string[] };
      return {
        ...base,
        kind: "judgement",
        check: { question: check.question, bar: check.bar, risks: [...check.risks] },
      };
    }
    case "acceptance":
      return { ...base, kind: "acceptance", check: { by: String((raw.check as { by: string }).by) } };
    default:
      throw new Error(`clause ${String(raw.id)} has unknown kind ${String(raw.kind)}`);
  }
}

/** Drops an absent `value` rather than carrying `undefined` into a hash. */
function normalisePredicate(predicate: Predicate): Predicate {
  const out: Predicate = { path: predicate.path, op: predicate.op };
  if (predicate.value !== undefined) out.value = predicate.value;
  return out;
}

/** Every reason one clarification item cannot be asked, with the phrase it must quote. */
export function clarifyProblems(raw: unknown, sentences: readonly Sentence[], label: string): string[] {
  if (!isObject(raw)) return [`${label}: a clarify item must be an object`];
  const problems = unknownKeys(raw, CLARIFY_KEYS, label);
  const sentence = raw.sentence;
  const phrase = raw.phrase;
  const question = raw.question;

  const grounded = typeof sentence === "string" ? groundedSentence(sentence, sentences) : null;
  if (!grounded) {
    problems.push(`${label}: sentence is not a sentence of the agreement: "${clip(String(sentence ?? ""))}"`);
  }
  if (typeof phrase !== "string" || plainText(phrase).length === 0) {
    problems.push(`${label}: missing phrase; a question must quote the words that caused it`);
  } else if (grounded && !normalise(grounded).toLowerCase().includes(normalise(phrase).toLowerCase())) {
    problems.push(`${label}: phrase "${clip(phrase)}" does not appear in that sentence`);
  }
  if (typeof question !== "string" || plainText(question).length === 0) {
    problems.push(`${label}: missing question`);
  } else {
    if (typeof phrase === "string" && !question.toLowerCase().includes(phrase.toLowerCase())) {
      problems.push(`${label}: question must quote the phrase "${clip(phrase)}" that caused it`);
    }
    problems.push(...wordingProblems(question).map((issue) => `${label}: question uses ${issue}`));
  }
  if (raw.options !== undefined) {
    if (!Array.isArray(raw.options) || raw.options.some((option) => typeof option !== "string")) {
      problems.push(`${label}: options must be an array of strings`);
    }
  }
  return problems;
}

/**
 * The whole proposal against the agreement, used by the model compiler before it asks for a repair.
 * Clause ids must be unique across the proposal; the gate also refuses duplicates.
 */
export function validateProposal(proposal: CompilerProposal, agreement: string): string[] {
  const sentences = splitSentences(agreement);
  const problems: string[] = [];
  const clauses = Array.isArray(proposal.clauses) ? proposal.clauses : [];
  const clarify = Array.isArray(proposal.clarify) ? proposal.clarify : [];
  const seen = new Set<string>();

  clauses.forEach((raw, index) => {
    const label = `clause ${index + 1}`;
    problems.push(...clauseProblems(raw, sentences, label));
    if (isObject(raw) && typeof raw.id === "string") {
      if (seen.has(raw.id)) problems.push(`${label}: duplicate id ${raw.id}`);
      seen.add(raw.id);
    }
  });
  clarify.forEach((raw, index) => {
    problems.push(...clarifyProblems(raw, sentences, `clarify ${index + 1}`));
  });
  if (clauses.length === 0 && clarify.length === 0) {
    problems.push("the compiler proposed no clause and asked no question");
  }
  return problems;
}

/**
 * Strict JSON extraction. Models behind a router often wrap the object in a markdown fence or put a
 * sentence of preamble in front of it; both are presentation, not a change to the object, so the
 * fence and the prose outside the braces are stripped. What remains must parse as one JSON object.
 * A reply with no object, or with malformed JSON, is an error, never an empty proposal.
 */
export function parseProposalJson(content: string): { value: unknown } | { error: string } {
  let text = String(content ?? "").trim();
  if (text.length === 0) return { error: "the reply was empty" };

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1] !== undefined) text = fenced[1].trim();

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { error: "the reply contained no JSON object" };
  try {
    return { value: JSON.parse(text.slice(start, end + 1)) as unknown };
  } catch (error) {
    return { error: `the reply was not valid JSON: ${(error as Error).message}` };
  }
}

/** The grounded sentence, or `null`. Exported because the gate's provenance needs the same answer. */
export function groundedSentence(claimed: string, sentences: readonly Sentence[]): string | null {
  const target = normalise(claimed);
  if (target.length === 0) return null;
  for (const sentence of sentences) {
    if (normalise(sentence.text) === target) return sentence.text;
  }
  return null;
}

function plainText(value: string): string {
  return value.trim();
}

function clip(text: string): string {
  const flat = normalise(text);
  return flat.length > 60 ? `${flat.slice(0, 57)}...` : flat;
}
