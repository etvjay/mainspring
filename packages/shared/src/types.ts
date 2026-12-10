import type { DeclaredCitation, Rubric, SourcedEnvelope } from "./policy.ts";

export type Hex = `0x${string}`;

/** Stage states. The Milestone* names are historical: milestoneId is the stage identifier. */
export type MilestoneState = "LOCKED" | "OPEN" | "SUBMITTED" | "SETTLED" | "REJECTED" | "PAID";

/** Application-level view of a whole agreement, as the console renders it. */
export type AgreementState = "DRAFT" | "ACTIVE" | "COMPLETED";
export type PartyRole = "CLIENT" | "CONTRACTOR" | "VERIFIER";
export type Verdict = "APPROVE" | "REJECT";

export interface SealRef {
  packageId: string;
  policyObjectId: string;
  /** 32-byte agreement commitment, also the Seal identity of every evidence ciphertext. */
  commitment: Hex;
}

export interface MilestoneRecord {
  id: number;
  state: MilestoneState;
  evidenceHash: Hex | null;
  blobId: string | null;
  blobObjectId: string | null;
  registeredEpoch: number | null;
  endEpoch: number | null;
  /** Unix seconds the registry stores. Rows indexed before 2026-12-09 hold milliseconds; read with `toUnixSeconds`. */
  evidenceExpiresAt: number | null;
  ciphertextBytes?: number;
  plaintextBytes?: number;
  openTx?: string;
  submitTx?: string;
  attestation?: { eventId: Hex; txHash: string; gasUsed: number; actionSequence: number };
}

export interface Condition {
  field: string;
  op: ">=" | ">" | "<=" | "<" | "==" | "!=" | "includes" | "exists" | "not-empty";
  value?: unknown;
}

export interface Rule {
  all?: Array<Condition | Rule>;
  any?: Array<Condition | Rule>;
}

export interface AgreementRecord {
  agreementId: Hex;
  title: string;
  client: string;
  contractor: string;
  verifier: string;
  /** Policy data: one escrowed amount per stage; the stage count is amounts.length. */
  amounts: string[];
  termEpochs: number;
  agreementEnd: number;
  policyHash: Hex;
  policyVersion: number;
  /** Whether an APPROVE releases the stage amount or only records verification. */
  releaseOnApproval: boolean;
  /** The legacy single rule. Ignored when `rubric` is present. */
  rule: Rule;
  /** The rubric compiled from the agreement's prose. Its hash is `policyHash`. */
  rubric?: Rubric;
  seal: SealRef;
  /** DRAFT until the payer's registration transaction lands, then FUNDED until every stage settles. */
  status: "DRAFT" | "FUNDED" | "COMPLETE";
  /** EIP-712 AgreementTerms signatures collected through /agreements/:id/sign. */
  signatures?: Record<string, { signer: string; signature: string; digest: string }>;
  /** Unix seconds the registry recorded the final settlement; absent until then. */
  completedAt?: number;
  createdAt: string;
  /** Null while the agreement is a DRAFT: the payer signs registration in their own wallet. */
  tx: { register: string; gasUsed: number } | null;
  milestones: MilestoneRecord[];
}

export interface EvidenceManifest {
  version: number;
  agreementId: Hex;
  milestoneId: number;
  submittedBy: string;
  submittedAt: string;
  deliverables: string[];
  metrics: Record<string, number | string>;
  attachments?: string[];
  /**
   * Rubric evidence (docs/POLICY.md). Present only for a policy compiled from prose:
   * one citation per named risk, and the external events the stage relies on. Both are claims the
   * verifier re-checks; neither is trusted because it is in the manifest.
   */
  citations?: DeclaredCitation[];
  sourcedEvents?: SourcedEnvelope[];
}

export interface Receipt {
  eventId: Hex;
  agreementId: Hex;
  milestoneId: number;
  action: number;
  evidenceHash: Hex;
  actionSequence: number;
  timestamp: number;
  blockNumber: number;
  logIndex: number;
  txHash: Hex;
}

export interface RuleEvaluation {
  approved: boolean;
  conditions: Array<{ field: string; op: string; expected?: unknown; actual?: unknown; ok: boolean }>;
  evaluatedAt: string;
}

/**
 * Stage.State as a uint8, exactly as the registry's enum orders it. REJECTED (5) is reserved:
 * since spec conformance a rejection returns the stage to OPEN, but earlier deployments can still
 * report 5 and consumers must keep decoding it.
 */
export const STAGE_STATE = {
  NONE: 0,
  LOCKED: 1,
  OPEN: 2,
  SUBMITTED: 3,
  SETTLED: 4,
  REJECTED: 5,
} as const;

export const STAGE_STATE_LABEL: Record<number, MilestoneState> = {
  0: "LOCKED",
  1: "LOCKED",
  2: "OPEN",
  3: "SUBMITTED",
  4: "SETTLED",
  5: "REJECTED",
};

/** Policy.flags bit 1: settle on approval. Without it, an approval records only. */
export const FLAG_RELEASE_ON_APPROVAL = 1;

export type StageStateCode = (typeof STAGE_STATE)[keyof typeof STAGE_STATE];

export interface RegistryPolicy {
  policyHash: Hex;
  policyVersion: number;
  termEpochs: number;
  agreementEnd: number;
  flags: number;
  amounts: bigint[];
}

/** @deprecated use EventAttestation */
export type RegistryAttestation = import("./eip712.ts").EventAttestation;

export interface RegistryAgreement {
  payer: Hex;
  payee: Hex;
  verifier: Hex;
  policyHash: Hex;
  policyVersion: number;
  stageCount: number;
  termEpochs: number;
  agreementEnd: number;
  createdAt: number;
  flags: number;
  active: boolean;
  /** Unix seconds the last stage settled; 0 while the agreement is in flight. */
  completedAt: number;
}

export interface RegistryStage {
  state: StageStateCode;
  amount: bigint;
  evidenceHash: Hex;
  /** `uint64` unix seconds as the contract stores it. Pre-fix submissions hold milliseconds on chain. */
  evidenceExpiresAt: number;
  submittedAt: number;
}
