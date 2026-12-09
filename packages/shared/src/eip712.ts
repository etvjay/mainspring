import { eip712Domain } from "./chain.ts";

/**
 * EIP-712 type definitions for the Arc attestation and the agreement terms.
 * Shared by backend, tests and frontend; the strings here ARE the preimages that get hashed,
 * so they must match the contract's source constant byte for byte.
 */

/** Canonical `EventAttestation` type string — identical to ReactiveEventRegistry.ATTESTATION_TYPEHASH's preimage. */
export const ATTESTATION_TYPE_STRING =
  "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";

/** keccak256(ATTESTATION_TYPE_STRING) — equals the contract's ATTESTATION_TYPEHASH constant. */
export const ATTESTATION_TYPEHASH = "0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984";

export const ATTESTATION_TYPES = {
  EventAttestation: [
    { name: "eventId", type: "bytes32" },
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "actionSequence", type: "uint64" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

/** What the parties sign off-chain before the agreement is registered and funded. */
export const AGREEMENT_TERMS_TYPE_STRING =
  "AgreementTerms(string title,bytes32 agreementId,address payer,address payee,address verifier,bytes32 policyHash,uint32 policyVersion,uint32 stageCount,bytes32 amountsHash,uint64 agreementEnd)";

export const AGREEMENT_TERMS_TYPEHASH = "0xea5b4f10a95fe65661c73de97a56cb81020ac8dac43cf70d9353d6063af6d2c0";

export const AGREEMENT_TERMS_TYPES = {
  AgreementTerms: [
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
  ],
} as const;

export const DOMAIN_TYPE_STRING = "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

/** keccak256(DOMAIN_TYPE_STRING). */
export const DOMAIN_TYPEHASH = "0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f";

export interface AgreementTerms {
  title: string;
  agreementId: `0x${string}`;
  payer: `0x${string}`;
  payee: `0x${string}`;
  verifier: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number;
  stageCount: number;
  amountsHash: `0x${string}`;
  agreementEnd: bigint;
}

export const ACTION = { APPROVE: 1, REJECT: 2 } as const;
export type Action = (typeof ACTION)[keyof typeof ACTION];

export interface EventAttestation {
  eventId: `0x${string}`;
  agreementId: `0x${string}`;
  milestoneId: number;
  action: number;
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number;
  actionSequence: bigint;
  deadline: bigint;
}

/* Console-facing names for the same preimages. `EVENT_ATTESTATION_*` is what the frontend imports;
 * the values are aliases, not copies, so a rename can never fork the hash. */
export const EVENT_ATTESTATION_TYPE_STRING = ATTESTATION_TYPE_STRING;
export const EVENT_ATTESTATION_TYPEHASH = ATTESTATION_TYPEHASH;
export const EVENT_ATTESTATION_TYPES = ATTESTATION_TYPES;
export const EVENT_ATTESTATION_FIELDS = ATTESTATION_TYPES.EventAttestation;
export const AGREEMENT_TERMS_FIELDS = AGREEMENT_TERMS_TYPES.AgreementTerms;
export const EVENT_ATTESTATION_PRIMARY_TYPE = "EventAttestation" as const;
export const AGREEMENT_TERMS_PRIMARY_TYPE = "AgreementTerms" as const;

export function attestationTypedData(payload: EventAttestation, verifyingContract: `0x${string}` | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: ATTESTATION_TYPES,
    primaryType: EVENT_ATTESTATION_PRIMARY_TYPE,
    message: payload,
  };
}

export function agreementTermsTypedData(payload: AgreementTerms, verifyingContract: `0x${string}` | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: AGREEMENT_TERMS_TYPES,
    primaryType: AGREEMENT_TERMS_PRIMARY_TYPE,
    message: payload,
  };
}

export const verdictCode = (verdict: "APPROVE" | "REJECT"): 1 | 2 => (verdict === "APPROVE" ? 1 : 2);
