/**
 * Mapping a verdict onto the attestation the verifier will sign.
 *
 * The mapping is deterministic and total:
 *
 *   decision          action              releaseBps
 *   release_full      APPROVE (1)         10000
 *   release_partial   APPROVE (1)         1..9999 (the verdict's own number)
 *   reject            REJECT  (2)         0
 *
 * ## Why releaseBps is inside the signed struct
 *
 * A signature that covers only the boolean action can be replayed with a different fraction: anyone
 * holding a `release_full` attestation could submit it as 0 bps, or a 4000 bps attestation as 10000.
 * So the graded payload extends the v1.1 `EventAttestation` with `releaseBps` and `verdictHash`, and
 * the EIP-712 type below covers both. `verdictHash` binds the committed reasoning artifact, so the
 * rationale that produced a fraction is recoverable and checkable after the money moves.
 *
 * The graded struct does not exist on the deployed v1.1 registry yet. Until the graded settlement
 * lands, `baseTypedData` returns the frozen v1.1 struct over the first nine fields — the same
 * payload `/evaluate` returns — which a v1.1 registry accepts, and which pins the base fields
 * byte-identically so the graded contract can keep them unchanged.
 */
import { ACTION, ATTESTATION_TYPES, type Hex } from "@mainspring/shared";
import { type TypedDataDomain, hashTypedData, keccak256, toBytes } from "viem";
import type { AttestationPayload } from "../verifier/engine.ts";
import type { JurorDecision, JurorVerdict } from "./types.ts";

/**
 * The graded struct the registry must declare for this signature to verify. Pinned here as the
 * handshake: the contract's `GRADED_ATTESTATION_TYPEHASH` must equal `GRADED_ATTESTATION_TYPEHASH`.
 */
export const GRADED_ATTESTATION_TYPE_STRING =
  "GradedEventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline,uint16 releaseBps,bytes32 verdictHash)";

/** keccak256(GRADED_ATTESTATION_TYPE_STRING). A graded contract that hashes a different string reverts. */
export const GRADED_ATTESTATION_TYPEHASH = keccak256(toBytes(GRADED_ATTESTATION_TYPE_STRING));

export const GRADED_ATTESTATION_TYPES = {
  GradedEventAttestation: [
    { name: "eventId", type: "bytes32" },
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "actionSequence", type: "uint64" },
    { name: "deadline", type: "uint64" },
    { name: "releaseBps", type: "uint16" },
    { name: "verdictHash", type: "bytes32" },
  ],
} as const;

/** The v1.1 payload the graded one extends; identical shape to `evaluate`'s `attestation`. */
export interface GradedAttestationPayload extends AttestationPayload {
  /** 0..10000. Signed, so a fraction cannot be swapped onto another verdict's signature. */
  releaseBps: number;
  /** keccak256 of the committed verdict content (verdict + rationale + grounding report). */
  verdictHash: Hex;
}

/** The action a decision carries. A partial release is still an approval on the v1.1 ladder. */
export function actionFor(decision: JurorDecision): number {
  return decision === "reject" ? ACTION.REJECT : ACTION.APPROVE;
}

/** Refuses a verdict whose decision and number disagree; the gate already rejects these, belt and braces. */
function assertConsistent(decision: JurorDecision, releaseBps: number): void {
  const ok =
    (decision === "release_full" && releaseBps === 10_000) ||
    (decision === "reject" && releaseBps === 0) ||
    (decision === "release_partial" && releaseBps > 0 && releaseBps < 10_000);
  if (!ok || !Number.isInteger(releaseBps)) {
    throw new Error(`verdict is inconsistent: ${decision} with releaseBps ${releaseBps}`);
  }
}

export interface GradedAttestationInput {
  eventId: Hex;
  agreementId: Hex;
  milestoneId: number;
  evidenceHash: Hex;
  policyHash: Hex;
  policyVersion: number;
  /** The chain's next sequence for this agreement, read from `arc.nextSequence`. */
  actionSequence: bigint;
  /** Unix seconds. */
  deadline: bigint;
  verdict: JurorVerdict;
  verdictHash: Hex;
}

/** Builds the payload the verifier signs. Pure: same inputs, same bytes, always. */
export function gradedAttestation(input: GradedAttestationInput): GradedAttestationPayload {
  assertConsistent(input.verdict.decision, input.verdict.releaseBps);
  return {
    eventId: input.eventId,
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    action: actionFor(input.verdict.decision),
    evidenceHash: input.evidenceHash,
    policyHash: input.policyHash,
    policyVersion: input.policyVersion,
    actionSequence: input.actionSequence,
    deadline: input.deadline,
    releaseBps: input.verdict.releaseBps,
    verdictHash: input.verdictHash,
  };
}

/** The nine fields the v1.1 registry hashes, in the order it hashes them. */
export function baseAttestation(payload: GradedAttestationPayload): AttestationPayload {
  const { releaseBps: _releaseBps, verdictHash: _verdictHash, ...base } = payload;
  return base;
}

export interface TypedData {
  domain: TypedDataDomain;
  types: typeof GRADED_ATTESTATION_TYPES | typeof ATTESTATION_TYPES;
  primaryType: "GradedEventAttestation" | "EventAttestation";
  message: Record<string, unknown>;
  digest: Hex;
}

/** EIP-712 over the graded struct. What a graded registry verifies. */
export function gradedTypedData(domain: TypedDataDomain, payload: GradedAttestationPayload): TypedData {
  const message = {
    eventId: payload.eventId,
    agreementId: payload.agreementId,
    milestoneId: payload.milestoneId,
    action: payload.action,
    evidenceHash: payload.evidenceHash,
    policyHash: payload.policyHash,
    policyVersion: payload.policyVersion,
    actionSequence: payload.actionSequence,
    deadline: payload.deadline,
    releaseBps: payload.releaseBps,
    verdictHash: payload.verdictHash,
  };
  return {
    domain,
    types: GRADED_ATTESTATION_TYPES,
    primaryType: "GradedEventAttestation",
    message,
    digest: hashTypedData({
      domain,
      types: GRADED_ATTESTATION_TYPES,
      primaryType: "GradedEventAttestation",
      message,
    }) as Hex,
  };
}

/** EIP-712 over the frozen v1.1 struct: the same typedData `/evaluate` returns, signable today. */
export function baseTypedData(domain: TypedDataDomain, payload: GradedAttestationPayload): TypedData {
  const message = baseAttestation(payload) as unknown as Record<string, unknown>;
  return {
    domain,
    types: ATTESTATION_TYPES,
    primaryType: "EventAttestation",
    message,
    digest: hashTypedData({
      domain,
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation",
      message: baseAttestation(payload),
    }) as Hex,
  };
}
