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

export interface RegistryEventBase {
  eventId: string;
  agreementId: `0x${string}`;
  txHash: `0x${string}`;
  blockNumber: number;
  logIndex: number;
  /** Monotonic per-agreement counter emitted by the registry. */
  sequence: number;
}

export type RegistryEvent =
  | (RegistryEventBase & { type: "AGREEMENT_CREATED"; client: `0x${string}`; contractor: `0x${string}` })
  | (RegistryEventBase & { type: "AGREEMENT_SIGNED"; party: `0x${string}` })
  | (RegistryEventBase & { type: "AGREEMENT_FUNDED"; amount: bigint })
  | (RegistryEventBase & {
      type: "MILESTONE_SUBMITTED";
      milestoneId: `0x${string}`;
      evidenceCommitment: `0x${string}`;
      evidenceExpiryEpoch: bigint;
    })
  | (RegistryEventBase & {
      type: "MILESTONE_VERIFIED";
      milestoneId: `0x${string}`;
      attestationDigest: `0x${string}`;
    })
  | (RegistryEventBase & {
      type: "MILESTONE_REJECTED";
      milestoneId: `0x${string}`;
      reason: string;
    })
  | (RegistryEventBase & { type: "PAYMENT_EXECUTED"; milestoneId: `0x${string}`; amount: bigint })
  | (RegistryEventBase & { type: "AGREEMENT_ADVANCED"; milestoneId: `0x${string}` })
  | (RegistryEventBase & { type: "AGREEMENT_COMPLETED"; amount: bigint });

/** Field order used by the subscriber when it hashes an event into an eventId. */
export const EVENT_ID_FIELDS = ["chainId", "txHash", "logIndex"] as const;
