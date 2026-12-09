/** EIP-712 type definitions for the Arc attestation. Shared by backend, tests and frontend. */
export declare const ATTESTATION_TYPES: {
  readonly EventAttestation: readonly [
    {
      readonly name: "eventId";
      readonly type: "bytes32";
    },
    {
      readonly name: "agreementId";
      readonly type: "bytes32";
    },
    {
      readonly name: "milestoneId";
      readonly type: "uint32";
    },
    {
      readonly name: "action";
      readonly type: "uint8";
    },
    {
      readonly name: "evidenceHash";
      readonly type: "bytes32";
    },
    {
      readonly name: "policyHash";
      readonly type: "bytes32";
    },
    {
      readonly name: "policyVersion";
      readonly type: "uint32";
    },
    {
      readonly name: "actionSequence";
      readonly type: "uint64";
    },
    {
      readonly name: "deadline";
      readonly type: "uint64";
    },
  ];
};
/** What the parties sign off-chain before the agreement is registered and funded. */
export declare const AGREEMENT_TERMS_TYPES: {
  readonly AgreementTerms: readonly [
    {
      readonly name: "title";
      readonly type: "string";
    },
    {
      readonly name: "agreementId";
      readonly type: "bytes32";
    },
    {
      readonly name: "payer";
      readonly type: "address";
    },
    {
      readonly name: "payee";
      readonly type: "address";
    },
    {
      readonly name: "verifier";
      readonly type: "address";
    },
    {
      readonly name: "policyHash";
      readonly type: "bytes32";
    },
    {
      readonly name: "policyVersion";
      readonly type: "uint32";
    },
    {
      readonly name: "stageCount";
      readonly type: "uint32";
    },
    {
      readonly name: "amountsHash";
      readonly type: "bytes32";
    },
    {
      readonly name: "agreementEnd";
      readonly type: "uint64";
    },
  ];
};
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
export declare const ACTION: {
  readonly APPROVE: 1;
  readonly REJECT: 2;
};
export type Action = (typeof ACTION)[keyof typeof ACTION];
export declare const ATTESTATION_TYPE_STRING =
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
