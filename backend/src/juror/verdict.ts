/**
 * The gate between a model's reply and a verdict.
 *
 * A reply is a *proposal*. It becomes a verdict only when it survives all of these, in order:
 *
 *   1. **Schema.** Exactly the five fields, of the right types, nothing invented: an unknown key, a
 *      string where an integer belongs, or a confidence of 1.4 is a malformed reply, not a verdict.
 *   2. **Decision arithmetic.** `releaseBps` must equal the decision: full is 10000, reject is 0,
 *      partial is 1..9999. A model that says "release_full" and 9500 has contradicted itself, and the
 *      gate refuses rather than picking one of the two readings.
 *   3. **Grounding.** Every citation must name an evidence ref that was supplied and quote text that
 *      is literally present in that item. A citation that fails is discarded; a verdict with no
 *      surviving citation is refused. One verified text citation is required even when other items
 *      are URL-only: a pointer is not evidence.
 *
 * A refused proposal becomes `reject` at 0 bps with the reason "insufficient evidence" — the same
 * outcome as a clause the evidence does not establish, never a guessed release. The problems are kept
 * in the grounding report so a reader can see the refusal was earned.
 */
import {
  type AdjudicateInput,
  JUROR_DECISIONS,
  type JurorCitation,
  type JurorDecision,
  type JurorVerdict,
} from "./types.ts";

/** What a model is allowed to send, before the gate has touched it. */
interface RawCitation {
  evidenceRef?: unknown;
  excerpt?: unknown;
}

interface RawDraft {
  decision?: unknown;
  releaseBps?: unknown;
  rationale?: unknown;
  citations?: unknown;
  confidence?: unknown;
}

const REQUIRED_KEYS = ["decision", "releaseBps", "rationale", "citations", "confidence"] as const;
const MAX_CITATIONS = 20;
const MAX_EXCERPT = 600;
const MIN_EXCERPT = 3;
const MAX_RATIONALE = 4000;

/** Whitespace is not meaning: a model may re-wrap a line without making its quote unfindable. */
export function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Parses a model reply into a draft, or reports why it is not one. */
export function parseDraft(reply: string): { draft: RawDraft | null; problems: string[] } {
  const trimmed = reply.trim();
  if (!trimmed) return { draft: null, problems: ["the reply was empty"] };
  let value: unknown;
  try {
    value = JSON.parse(stripCodeFence(trimmed));
  } catch {
    return { draft: null, problems: ["the reply was not valid JSON"] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { draft: null, problems: ["the reply was not a JSON object"] };
  }
  const record = value as Record<string, unknown>;
  const extra = Object.keys(record).filter((key) => !(REQUIRED_KEYS as readonly string[]).includes(key));
  const problems: string[] = [];
  if (extra.length > 0)
    problems.push(`unknown field(s) ${extra.join(", ")}; return exactly ${REQUIRED_KEYS.join(", ")}`);
  for (const key of REQUIRED_KEYS) if (!(key in record)) problems.push(`missing field "${key}"`);
  return { draft: record, problems };
}

function stripCodeFence(text: string): string {
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(text);
  return fenced?.[1] ?? text;
}

/** Structural problems that make a draft unusable before grounding is even attempted. */
function shapeProblems(draft: RawDraft): string[] {
  const problems: string[] = [];
  if (typeof draft.decision !== "string" || !JUROR_DECISIONS.includes(draft.decision as JurorDecision)) {
    problems.push(`decision must be one of ${JUROR_DECISIONS.join(", ")}`);
  }
  if (typeof draft.releaseBps !== "number" || !Number.isInteger(draft.releaseBps)) {
    problems.push("releaseBps must be an integer");
  }
  if (typeof draft.rationale !== "string" || draft.rationale.trim().length === 0) {
    problems.push("rationale must be a non-empty string");
  } else if (draft.rationale.length > MAX_RATIONALE) {
    problems.push(`rationale must be at most ${MAX_RATIONALE} characters`);
  }
  if (!Array.isArray(draft.citations)) {
    problems.push("citations must be an array");
  } else if (draft.citations.length > MAX_CITATIONS) {
    problems.push(`citations must contain at most ${MAX_CITATIONS} items`);
  }
  if (typeof draft.confidence !== "number" || !Number.isFinite(draft.confidence)) {
    problems.push("confidence must be a number between 0 and 1");
  } else if (draft.confidence < 0 || draft.confidence > 1) {
    problems.push("confidence must be between 0 and 1");
  }
  return problems;
}

/** The arithmetic the decision commits to. Both sides are checked; neither is repaired. */
function arithmeticProblem(decision: JurorDecision, releaseBps: number): string | null {
  if (!Number.isInteger(releaseBps) || releaseBps < 0 || releaseBps > 10_000) {
    return "releaseBps must be an integer between 0 and 10000";
  }
  if (decision === "release_full" && releaseBps !== 10_000) return "release_full requires releaseBps 10000";
  if (decision === "reject" && releaseBps !== 0) return "reject requires releaseBps 0";
  if (decision === "release_partial" && (releaseBps === 0 || releaseBps === 10_000)) {
    return "release_partial requires releaseBps between 1 and 9999";
  }
  return null;
}

/** Evidence indexed by ref, for locating an excerpt. */
function textByRef(input: AdjudicateInput): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of input.evidence) {
    if (typeof item.text === "string" && item.text.trim()) map.set(item.ref, item.text);
  }
  return map;
}

/**
 * Verifies every citation and keeps the ones that survive. Problems name the citation so a repair
 * attempt can fix it rather than regenerate blindly.
 */
function groundCitations(
  raw: unknown,
  input: AdjudicateInput,
): { citations: JurorCitation[]; problems: string[]; verifiedTextCitation: boolean } {
  const problems: string[] = [];
  const citations: JurorCitation[] = [];
  const texts = textByRef(input);
  const refs = new Set(input.evidence.map((item) => item.ref));
  let verifiedTextCitation = false;

  for (const [index, item] of (Array.isArray(raw) ? raw : []).entries()) {
    const citation = (item ?? {}) as RawCitation;
    const ref = typeof citation.evidenceRef === "string" ? citation.evidenceRef : "";
    const excerpt = typeof citation.excerpt === "string" ? citation.excerpt : "";
    if (!ref) {
      problems.push(`citation ${index + 1} has no evidenceRef`);
      continue;
    }
    if (!refs.has(ref)) {
      problems.push(`citation ${index + 1} cites "${ref}", which is not evidence you were given`);
      continue;
    }
    if (normalise(excerpt).length < MIN_EXCERPT) {
      problems.push(`citation ${index + 1} has no usable excerpt`);
      continue;
    }
    if (excerpt.length > MAX_EXCERPT) {
      problems.push(`citation ${index + 1} excerpt is longer than ${MAX_EXCERPT} characters`);
      continue;
    }
    const text = texts.get(ref);
    if (text === undefined) {
      problems.push(`citation ${index + 1} quotes "${ref}", which has no text to verify a quote against`);
      continue;
    }
    if (!normalise(text).includes(normalise(excerpt))) {
      problems.push(`citation ${index + 1} excerpt is not present in "${ref}"`);
      continue;
    }
    verifiedTextCitation = true;
    citations.push({ evidenceRef: ref, excerpt });
  }

  if (citations.length === 0) problems.push("a decision must cite at least one verifiable evidence excerpt");
  return { citations, problems, verifiedTextCitation };
}

export interface GroundedDraft {
  verdict: JurorVerdict;
  /**
   * Whether the reply became a verdict. `problems` is empty on a clean accept, lists discarded
   * citations on an accept with warnings, and explains a refusal when this is false.
   */
  grounded: boolean;
  problems: string[];
}

/**
 * Accepts one model reply as a verdict, or explains why it is not one. `meta` is stamped here, never
 * taken from the model, so a verdict always names the code that produced it.
 */
export function groundVerdict(
  reply: string,
  input: AdjudicateInput,
  meta: { model: string; modelVersion: string; promptVersion: string; adjudicatedAt: string },
): GroundedDraft {
  const parsed = parseDraft(reply);
  if (!parsed.draft) return { verdict: refusedVerdict(meta), grounded: false, problems: parsed.problems };
  const draft = parsed.draft;
  const problems = [...parsed.problems, ...shapeProblems(draft)];
  if (problems.length > 0) return { verdict: refusedVerdict(meta), grounded: false, problems };

  const decision = draft.decision as JurorDecision;
  const releaseBps = draft.releaseBps as number;
  const arithmetic = arithmeticProblem(decision, releaseBps);
  if (arithmetic) return { verdict: refusedVerdict(meta), grounded: false, problems: [arithmetic] };

  const grounded = groundCitations(draft.citations, input);
  if (!grounded.verifiedTextCitation) {
    return { verdict: refusedVerdict(meta), grounded: false, problems: grounded.problems };
  }

  return {
    verdict: {
      decision,
      releaseBps,
      rationale: (draft.rationale as string).trim(),
      citations: grounded.citations,
      confidence: draft.confidence as number,
      ...meta,
    },
    grounded: true,
    problems: grounded.problems,
  };
}

/**
 * The refusal verdict: zero release, no citations, and a reason a reader can check. Used both when
 * the model says the evidence is insufficient and when the gate refuses its reply.
 */
export function refusedVerdict(meta: {
  model: string;
  modelVersion: string;
  promptVersion: string;
  adjudicatedAt: string;
}): JurorVerdict {
  return {
    decision: "reject",
    releaseBps: 0,
    rationale: "insufficient evidence: no grounded, cited verdict could be reached from the supplied evidence",
    citations: [],
    confidence: 0,
    ...meta,
  };
}
