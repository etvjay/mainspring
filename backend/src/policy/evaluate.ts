import { createHmac, timingSafeEqual } from "node:crypto";
/**
 * Settling a rubric against evidence.
 *
 * This is the half that may never be non-deterministic. `evaluateRubric` is a function of
 * (rubric, evidence, sourced events, acceptance records): no clock except the `evaluatedAt` stamp,
 * no network, no model. Two verifiers given the same inputs produce the same verdicts, which is
 * what makes a dispute reviewable instead of rhetorical.
 *
 * ## Per clause kind
 *
 *   - `mechanical` — one predicate over the evidence. Missing value or unknown operator fails.
 *   - `sourced` — a delivered event whose producer matches, whose proof verifies, and whose claims
 *     satisfy every assertion. A proof that does not verify fails the clause *closed*: an unverified
 *     event is treated as absent, never as true.
 *   - `judgement` — one verbatim quote per named risk. The quote is located in the evidence text, so
 *     a citation that is not literally present cannot pass. A risk with no quote fails the clause.
 *   - `acceptance` — the parties' recorded acceptance. Absent acceptance is a fail, not a pass.
 *
 * The evaluator never decides *whether a quote is convincing* — that is a human or model judgement
 * performed earlier and frozen into the rubric. It decides only presence, provenance and order.
 */
import {
  type AcceptanceCheck,
  type Citation,
  type ClauseVerdict,
  type DeclaredCitation,
  type Hex,
  type JudgementCheck,
  type MechanicalCheck,
  type PredicateResult,
  type RequiredEvidence,
  type Rubric,
  type RubricClause,
  type SourcedCheck,
  type SourcedEnvelope,
  type VerdictDocument,
  evaluatePredicate,
  rubricHash,
  sourcedEnvelopeCommitment,
  sourcedEnvelopePreimage,
  validateRubric,
} from "@mainspring/shared";

/** The evidence a rubric is settled against: the manifest plus the sources that were delivered. */
export interface RubricEvidence {
  /** The decrypted manifest, exactly as its commitment was taken. */
  manifest: Record<string, unknown>;
  /** The parties' acceptance records, keyed by accepting party. */
  acceptances?: Record<string, { acceptedAt: string; note?: string }>;
}

/**
 * The secrets that can authenticate a producer. A producer with no secret fails verification; this
 * is a closed list on purpose — "somebody signed it" is not a source.
 */
export type ProducerSecrets = Record<string, string>;

export interface EvaluateRubricInput {
  rubric: Rubric;
  evidence: RubricEvidence;
  /** Producer id (`github:owner/repo`) → shared HMAC secret. */
  secrets: ProducerSecrets;
  /** The commitment the chain holds. When present, a rubric that does not hash to it is refused. */
  expectedPolicyHash?: Hex;
  /** Recorded in the verdict document: which model (or stub) shaped any judgement citation. */
  model: string;
  /** Injected so tests are not clock-dependent. Defaults to now. */
  evaluatedAt?: string;
  agreementId: Hex;
  milestoneId: number;
}

export interface RubricEvaluation {
  approved: boolean;
  clauses: ClauseVerdict[];
  /** Every clause passed. `approved` is this AND nothing else. */
  rubricHash: Hex;
  document: VerdictDocument;
}

/**
 * Verifies a sourced envelope's proof. Returns the reason it failed, or `null` when it holds.
 *
 * Failures are enumerated rather than collapsed so a verdict can say *why* an event did not count:
 * a mismatched body, a producer nobody trusts, and an absent signature are different accidents.
 */
export function verifySourcedEvent(
  envelope: SourcedEnvelope,
  secrets: ProducerSecrets,
): { ok: true; preimage: string } | { ok: false; reason: string } {
  if (envelope.sourceKind !== "webhook") return { ok: false, reason: `unsupported sourceKind ${envelope.sourceKind}` };

  const secret = secrets[envelope.sourceId];
  if (!secret) return { ok: false, reason: `no trust anchor for producer ${envelope.sourceId}` };

  const recomputed = sourcedEnvelopeCommitment(envelope);
  if (recomputed.toLowerCase() !== envelope.eventCommitment.toLowerCase()) {
    return { ok: false, reason: "the event body does not match its own commitment" };
  }

  const [scheme, signature] = String(envelope.sourceProof ?? "").split(":");
  if (scheme !== "hmac-sha256" || !signature) {
    return { ok: false, reason: `unsupported proof ${envelope.sourceProof}` };
  }

  const preimage = sourcedEnvelopePreimage(envelope);
  const expected = createHmac("sha256", secret).update(preimage, "utf8").digest("hex");
  const given = signature.toLowerCase();
  if (given.length !== expected.length) return { ok: false, reason: "signature length mismatch" };
  if (!timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"))) {
    return { ok: false, reason: "signature does not verify" };
  }
  return { ok: true, preimage };
}

/** Resolves a citation's location to the evidence text it names. Unknown locations resolve to null. */
export function evidenceTextAt(manifest: Record<string, unknown>, location: string): string | null {
  const match = location.match(/^([A-Za-z0-9_]+)(?:\[(\d+)\])?$/);
  if (!match) return null;
  const [, key, index] = match;
  const value = manifest[key as string];
  if (index !== undefined) {
    if (!Array.isArray(value)) return null;
    const entry = value[Number(index)];
    return typeof entry === "string" ? entry : null;
  }
  return typeof value === "string" ? value : null;
}

/**
 * Checks one declared citation: the location must name real evidence text and the quote must appear
 * in it verbatim. A quote that is not literally present is not a citation, whatever the submitter
 * intended, so this is where a fabricated quote dies.
 */
export function verifyCitation(citation: DeclaredCitation, manifest: Record<string, unknown>): Citation | null {
  const text = evidenceTextAt(manifest, citation.location);
  if (text === null) return null;
  const quote = String(citation.quote ?? "");
  if (quote.trim().length === 0) return null;
  const at = text.indexOf(quote);
  if (at < 0) return null;
  return { risk: citation.risk, quote, location: `${citation.location}#${at}-${at + quote.length}` };
}

function describeEvidenceGap(required: RequiredEvidence, manifest: Record<string, unknown>): string | null {
  const attachments = Array.isArray(manifest.attachments) ? manifest.attachments.map((a) => String(a)) : [];
  const missingFiles = required.fileTypes.filter(
    (type) => !attachments.some((name) => name.toLowerCase().endsWith(`.${type.toLowerCase()}`)),
  );
  if (missingFiles.length > 0) return `evidence is missing required file type(s): ${missingFiles.join(", ")}`;
  return null;
}

function evaluateMechanical(clause: RubricClause & { check: MechanicalCheck }, manifest: Record<string, unknown>) {
  const result = evaluatePredicate(clause.check.predicate, manifest);
  return {
    verdict: (result.ok ? "PASS" : "FAIL") as ClauseVerdict["verdict"],
    met: result.ok ? 1 : 0,
    predicates: [result],
    reason: result.ok
      ? `${result.path} ${result.op} ${String(result.value)} held (${String(result.actual)})`
      : `${result.path} ${result.op} ${String(result.value)} failed (actual ${String(result.actual)})`,
  };
}

function evaluateSourced(
  clause: RubricClause & { check: SourcedCheck },
  evidence: RubricEvidence,
  secrets: ProducerSecrets,
) {
  // Sourced events travel inside the manifest, so they are covered by the evidence commitment the
  // chain holds. Reading them from anywhere else would let a verifier be fed facts nobody committed.
  const declared = Array.isArray(evidence.manifest.sourcedEvents) ? evidence.manifest.sourcedEvents : [];
  const delivered = declared.filter(
    (event): event is SourcedEnvelope => Boolean(event) && typeof event === "object" && "sourceProof" in event,
  );
  const matching = delivered.filter(
    (event) => event.sourceId === clause.check.sourceId && event.eventType === clause.check.eventType,
  );
  if (matching.length === 0) {
    return {
      verdict: "FAIL" as const,
      met: 0,
      predicates: [] as PredicateResult[],
      reason: `no ${clause.check.eventType} event from ${clause.check.sourceId} was delivered`,
    };
  }

  let lastReason = "no delivered event satisfied the clause";
  for (const event of matching) {
    const verified = verifySourcedEvent(event, secrets);
    if (!verified.ok) {
      // Fail closed and keep looking: a forged event must not poison a legitimate one.
      lastReason = `the delivered event did not verify: ${verified.reason}`;
      continue;
    }
    const assertions: PredicateResult[] = clause.check.assert.map((predicate) =>
      evaluatePredicate(predicate, event.claims),
    );
    if (assertions.every((result) => result.ok)) {
      return {
        verdict: "PASS" as const,
        met: 1,
        predicates: assertions,
        reason: `${clause.check.eventType} from ${clause.check.sourceId} verified and satisfied every assertion`,
      };
    }
    lastReason = assertions
      .filter((result) => !result.ok)
      .map((result) => `${result.path} ${result.op} ${String(result.value)} failed (actual ${String(result.actual)})`)
      .join("; ");
  }
  const forgeable = matching.some((event) => !verifySourcedEvent(event, secrets).ok);
  return {
    verdict: "FAIL" as const,
    met: 0,
    predicates: [] as PredicateResult[],
    reason: forgeable ? `fail closed: ${lastReason}` : lastReason,
  };
}

function evaluateJudgement(clause: RubricClause & { check: JudgementCheck }, evidence: RubricEvidence) {
  const declared = Array.isArray(evidence.manifest.citations)
    ? (evidence.manifest.citations as DeclaredCitation[])
    : [];
  const citations: Citation[] = [];
  const unaddressed: string[] = [];
  for (const risk of clause.check.risks) {
    const candidate = declared.find((entry) => String(entry.risk ?? "").trim() === risk.trim());
    const verified = candidate ? verifyCitation(candidate, evidence.manifest) : null;
    if (verified) citations.push(verified);
    else unaddressed.push(risk);
  }
  return {
    verdict: (unaddressed.length === 0 ? "PASS" : "FAIL") as ClauseVerdict["verdict"],
    met: citations.length,
    citations,
    unaddressedRisks: unaddressed,
    reason:
      unaddressed.length === 0
        ? `${citations.length} of ${clause.check.risks.length} risks cited with a verbatim quote`
        : `no verifiable quote for: ${unaddressed.join(", ")}`,
  };
}

function evaluateAcceptance(clause: RubricClause & { check: AcceptanceCheck }, evidence: RubricEvidence) {
  const record = evidence.acceptances?.[clause.check.by];
  return {
    verdict: (record ? "PASS" : "FAIL") as ClauseVerdict["verdict"],
    met: record ? 1 : 0,
    reason: record
      ? `${clause.check.by} accepted at ${record.acceptedAt}`
      : `no acceptance recorded for ${clause.check.by}`,
  };
}

/** Settles every clause and returns the verdict document the attestation's evidence hash commits to. */
export function evaluateRubric(input: EvaluateRubricInput): RubricEvaluation {
  const problems = validateRubric(input.rubric);
  if (problems.length > 0) throw new Error(`rubric is not evaluable: ${problems.join("; ")}`);

  const hash = rubricHash(input.rubric);
  if (input.expectedPolicyHash && hash.toLowerCase() !== input.expectedPolicyHash.toLowerCase()) {
    throw Object.assign(
      new Error(`rubric hash ${hash} does not match the signed policy hash ${input.expectedPolicyHash}`),
      {
        status: 422,
      },
    );
  }

  const clauses: ClauseVerdict[] = input.rubric.clauses.map((clause) => {
    const gap = describeEvidenceGap(clause.evidence, input.evidence.manifest);
    let outcome: Omit<ClauseVerdict, "clauseId" | "kind" | "threshold">;
    if (gap) {
      outcome = { verdict: "FAIL", met: 0, reason: gap };
    } else if (clause.kind === "mechanical") {
      outcome = evaluateMechanical(clause as RubricClause & { check: MechanicalCheck }, input.evidence.manifest);
    } else if (clause.kind === "sourced") {
      outcome = evaluateSourced(clause as RubricClause & { check: SourcedCheck }, input.evidence, input.secrets);
    } else if (clause.kind === "judgement") {
      outcome = evaluateJudgement(clause as RubricClause & { check: JudgementCheck }, input.evidence);
    } else {
      outcome = evaluateAcceptance(clause as RubricClause & { check: AcceptanceCheck }, input.evidence);
    }
    return {
      clauseId: clause.id,
      kind: clause.kind,
      verdict: outcome.verdict,
      met: Math.min(outcome.met, clause.threshold),
      threshold: clause.threshold,
      reason: outcome.reason,
      ...(outcome.predicates ? { predicates: outcome.predicates } : {}),
      ...(outcome.citations ? { citations: outcome.citations } : {}),
      ...(outcome.unaddressedRisks ? { unaddressedRisks: outcome.unaddressedRisks } : {}),
    };
  });

  const approved = clauses.every((clause) => clause.verdict === "PASS");
  const document: VerdictDocument = {
    schemaVersion: 1,
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    policyHash: (input.expectedPolicyHash ?? hash) as Hex,
    rubricHash: hash,
    model: input.model,
    evaluatedAt: input.evaluatedAt ?? new Date().toISOString(),
    approved,
    clauses,
  };
  return { approved, clauses, rubricHash: hash, document };
}
