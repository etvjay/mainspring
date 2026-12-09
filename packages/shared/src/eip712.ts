import { keccak256, toBytes } from "viem";
import { eip712Domain, type HexAddress } from "./chain.js";
import type { AgreementTerms, EventAttestation } from "./types.js";

/**
 * Canonical EIP-712 preimages published by the contracts team
 * (handoffs/eip712.json). Do not retype, reorder or "clean up" these strings:
 * the registry hashes exactly these bytes.
 */
export const EVENT_ATTESTATION_TYPE_STRING =
  "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";

export const AGREEMENT_TERMS_TYPE_STRING =
  "AgreementTerms(string title,bytes32 agreementId,address payer,address payee,address verifier,bytes32 policyHash,uint32 policyVersion,uint32 stageCount,bytes32 amountsHash,uint64 agreementEnd)";

export const EVENT_ATTESTATION_TYPEHASH = keccak256(toBytes(EVENT_ATTESTATION_TYPE_STRING));
export const AGREEMENT_TERMS_TYPEHASH = keccak256(toBytes(AGREEMENT_TERMS_TYPE_STRING));

export const EVENT_ATTESTATION_FIELDS = [
  { name: "eventId", type: "bytes32" },
  { name: "agreementId", type: "bytes32" },
  { name: "milestoneId", type: "uint32" },
  { name: "action", type: "uint8" },
  { name: "evidenceHash", type: "bytes32" },
  { name: "policyHash", type: "bytes32" },
  { name: "policyVersion", type: "uint32" },
  { name: "actionSequence", type: "uint64" },
  { name: "deadline", type: "uint64" },
] as const;

export const EVENT_ATTESTATION_TYPES = {
  EventAttestation: EVENT_ATTESTATION_FIELDS,
} as const;

export const AGREEMENT_TERMS_FIELDS = [
  { name: "title", type: "string" },
  { name: "agreementId", type: "bytes32" },
  { name: "payer", type: "address" },
  { name: "payee", type: "address" },
  { name: "verifier", type: "address" },
  { name: "policyHash", type: "bytes32" },
  { name: "policyVersion", type: "uint32" },
  { name: "stageCount", type: "uint32" },
  { name: "amountsHash", type: "bytes32" },
  { name: "agreementEnd", type: "uint64" },
] as const;

export const AGREEMENT_TERMS_TYPES = {
  AgreementTerms: AGREEMENT_TERMS_FIELDS,
} as const;

export const EVENT_ATTESTATION_PRIMARY_TYPE = "EventAttestation" as const;
export const AGREEMENT_TERMS_PRIMARY_TYPE = "AgreementTerms" as const;

export const verdictCode = (verdict: "APPROVE" | "REJECT"): 1 | 2 => (verdict === "APPROVE" ? 1 : 2);

export function attestationTypedData(payload: EventAttestation, verifyingContract: HexAddress | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: EVENT_ATTESTATION_TYPES,
    primaryType: EVENT_ATTESTATION_PRIMARY_TYPE,
    message: payload,
  };
}

export function agreementTermsTypedData(payload: AgreementTerms, verifyingContract: HexAddress | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: AGREEMENT_TERMS_TYPES,
    primaryType: AGREEMENT_TERMS_PRIMARY_TYPE,
    message: payload,
  };
}

/** @deprecated use EVENT_ATTESTATION_TYPEHASH */
export const ATTESTATION_TYPEHASH = EVENT_ATTESTATION_TYPEHASH;
