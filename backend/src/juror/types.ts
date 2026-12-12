/**
 * The juror's public shapes.
 *
 * A juror reads one clause of an agreement in natural language, the evidence the payee submitted,
 * and decides what fraction of that milestone's payment the clause releases. Unlike the rule engine
 * in `verifier/`, the decision *is* natural-language reasoning — "20 tubers of normal size", "a
 * website good enough to launch" have no predicate that settles them. So the output is graded
 * (basis points, not a boolean) and cited (every decision quotes the evidence it rests on).
 *
 * Nothing in here signs. A verdict is a proposal; the verifier's own key signs the attestation the
 * juror module builds from it.
 */

export type JurorDecision = "release_full" | "release_partial" | "reject";

export const JUROR_DECISIONS: readonly JurorDecision[] = ["release_full", "release_partial", "reject"];

/** One evidence item as the juror is shown it. `ref` is the caller's handle; a citation quotes it. */
export interface JurorEvidence {
  /** Stable within one adjudication: `manifest`, `attachment:site.png`, `url:https://…`. */
  ref: string;
  mime?: string;
  /** The text the juror may quote. An item with no text is a pointer, not evidence. */
  text?: string;
  url?: string;
}

export interface AdjudicateInput {
  /** The clause, verbatim from the agreement. The juror judges the evidence against these words. */
  clause: string;
  /** How the parties described the release for a partial outcome. Free prose; optional. */
  gradingScale?: string;
  evidence: JurorEvidence[];
  /** Agreement-level framing that applies to every clause (scope, term, prior milestones). */
  context?: string;
}

export interface JurorCitation {
  evidenceRef: string;
  /** Copied verbatim from that item's text; the gate refuses an excerpt it cannot locate. */
  excerpt: string;
}

/**
 * The verdict as stored. `model`, `modelVersion`, `promptVersion` and `adjudicatedAt` are stamped by
 * this service, never by the model, so a verdict can always be traced to the code that produced it.
 */
export interface JurorVerdict {
  decision: JurorDecision;
  /** 10000 for a full release, 0 for a rejection, 1..9999 for a partial one. */
  releaseBps: number;
  rationale: string;
  citations: JurorCitation[];
  confidence: number;
  model: string;
  modelVersion: string;
  promptVersion: string;
  adjudicatedAt: string;
}

export type GroundingStatus = "grounded" | "insufficient_evidence";

/** The audit record for how the stored verdict was reached. Kept beside it, never folded into it. */
export interface GroundingReport {
  status: GroundingStatus;
  /** Why a model verdict was refused, or which citations were discarded. Empty when grounded. */
  problems: string[];
  /** Model replies spent before the verdict was accepted or refused (1..maxExchanges). */
  attempts: number;
}

export interface Adjudication {
  verdict: JurorVerdict;
  grounding: GroundingReport;
  /**
   * The committed reasoning artifact: canonical JSON of the input fingerprint, verdict and grounding
   * report, and the keccak256 of exactly those bytes. Store it (Morse/Walrus); its hash is what the
   * graded attestation binds as `verdictHash`.
   */
  content: { json: string; hash: `0x${string}`; contentType: "application/json" };
}

export interface JurorMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** A model reply. `servedModel` is what the endpoint says it served, not what was requested. */
export interface JurorReply {
  text: string;
  servedModel: string | null;
}

/** The seam a model plugs into. A test passes a scripted implementation; production passes a client. */
export interface JurorModel {
  /** Recorded as `model` in every verdict. */
  readonly id: string;
  complete(messages: JurorMessage[]): Promise<JurorReply>;
}

/** What `/health` reports about the juror. Never carries the key or the base URL. */
export interface JurorStatus {
  configured: boolean;
  model: string | null;
  promptVersion: string;
  appealModel: string | null;
}

/** A call failed because of the service, not the agreement. A model outage is never a verdict. */
export function jurorError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}
