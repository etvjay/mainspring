export type Hex = `0x${string}`;

export type MilestoneState = "LOCKED" | "OPEN" | "SUBMITTED" | "PAID" | "REJECTED";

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
  milestoneCount: number;
  amountPerMilestone: string;
  termEpochs: number;
  agreementEnd: number;
  policyHash: Hex;
  policyVersion: number;
  rule: Rule;
  seal: SealRef;
  status: "FUNDED" | "COMPLETE";
  createdAt: string;
  tx: { register: string; gasUsed: number };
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
