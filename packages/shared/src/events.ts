/** Event schemas the backend depends on, in one place. */
export const ARC_EVENTS = {
  AgreementRegistered:
    "AgreementRegistered(bytes32,address,address,address,bytes32,uint32,uint32,uint32,uint64,uint8,uint256)",
  StageOpened: "StageOpened(bytes32,uint32)",
  EvidenceSubmitted: "EvidenceSubmitted(bytes32,uint32,bytes32,uint64,uint64)",
  StageRejected: "StageRejected(bytes32,uint32,bytes32,bytes32,uint64,uint64,uint64)",
  ExecutionReceipt: "ExecutionReceipt(bytes32,uint32,bytes32,uint8,bytes32,uint64,uint64)",
  AgreementCompleted: "AgreementCompleted(bytes32,uint64)",
  Withdrawal: "Withdrawal(address,uint256)",
} as const;

/** Walrus package event identities used by the Sui-side subscriber. */
export const WALRUS_EVENTS = {
  packageId: "0xd84704c17fc870b8764832c535aa6b11f21a95cd6f5bb38a9b07d2cf42220c66",
  BlobRegistered: "::events::BlobRegistered",
  BlobCertified: "::events::BlobCertified",
} as const;

export const SEAL_KEY_SERVERS = [
  "0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75",
  "0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8",
  "0x6068c0acb197dddbacd4746a9de7f025b2ed5a5b6c1b1ab44dade4426d141da2",
  "0x5466b7df5c15b508678d51496ada8afab0d6f70a01c10613123382b1b8131007",
] as const;

export const SEAL_THRESHOLD = 3;

/** Event vocabulary the console renders and the subscriber publishes. */
export const AGREEMENT_EVENT_TYPES = [
  "AGREEMENT_CREATED",
  "AGREEMENT_SIGNED",
  "AGREEMENT_FUNDED",
  "MILESTONE_SUBMITTED",
  "MILESTONE_VERIFIED",
  "MILESTONE_REJECTED",
  "PAYMENT_EXECUTED",
  "AGREEMENT_ADVANCED",
  "AGREEMENT_COMPLETED",
] as const;

export type AgreementEventType = (typeof AGREEMENT_EVENT_TYPES)[number];
