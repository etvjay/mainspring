/** EIP-712 type definitions for the Arc attestation. Shared by backend, tests and frontend. */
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

export const ATTESTATION_TYPE_STRING =
  "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";

export interface EventAttestation {
  eventId: `0x${string}`;
  agreementId: `0x${string}`;
  milestoneId: number | bigint;
  action: number;
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number | bigint;
  actionSequence: bigint;
  deadline: bigint;
}
