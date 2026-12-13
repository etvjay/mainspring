import { NETWORKS } from "./network.ts";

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

/**
 * The key servers the selected Seal network accepts. This is a derived view of `network.ts`, never a
 * second list: a mainnet package paired with a testnet key server is the exact mismatch the network
 * check refuses.
 */
export const SEAL_KEY_SERVERS = NETWORKS.testnet.seal.keyServerIds;

export const SEAL_THRESHOLD = NETWORKS.testnet.seal.threshold;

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
