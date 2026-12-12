import type {
  AgreementEventType,
  AgreementState,
  MilestoneState,
  PartyRole,
  Verdict,
} from "@mainspring/shared";

export type Hex = `0x${string}`;
export type Role = PartyRole;
export type EventType = AgreementEventType;
export type { AgreementState, MilestoneState, Verdict };

export interface Party {
  role: Role;
  name: string;
  address: Hex;
  suiAddress?: string;
  signedAt?: string;
}

export type EvidenceStatus = "AVAILABLE" | "EXPIRING" | "EXPIRED";

export interface Evidence {
  blobId: string;
  /**
   * Walrus end epoch — storage metadata only. Walrus epochs and the Sui epoch behind
   * `/api/walrus/clock` are different counters, so this number can never be turned into a time
   * remaining. The countdown follows `retentionExpiresAt`.
   */
  expiryEpoch: number;
  /**
   * Unix seconds the registry records as this evidence's retention floor (`evidenceExpiresAt`).
   * Normative for every countdown. Absent when the index has not seen the commitment yet; the page
   * then says so rather than estimating from `expiryEpoch`.
   */
  retentionExpiresAt?: number;
  uploadedAt: string;
  sizeBytes: number;
  contentType: string;
  fileName: string;
  /** keccak256 over the ciphertext manifest, mirrored on-chain. */
  evidenceCommitment: Hex;
  uploader: Hex;
  /** Seal policy object id that gates decryption. */
  policyId: string;
  status: EvidenceStatus;
}

export interface Attestation {
  id: string;
  eventId: string;
  verdict: Verdict;
  signer: Hex;
  signature: Hex;
  typedDataDigest: Hex;
  signedAt: string;
  reason?: string;
}

export interface Milestone {
  id: string;
  agreementId: string;
  index: number;
  title: string;
  description: string;
  amountUsdc: string;
  state: MilestoneState;
  dueAt?: string;
  evidence: Evidence[];
  submittedAt?: string;
  decidedAt?: string;
  rejectionReason?: string;
  submitTxHash?: Hex;
  paymentTxHash?: Hex;
  attestation?: Attestation;
}

export interface Agreement {
  id: string;
  code: string;
  title: string;
  description: string;
  state: AgreementState;
  client: Party;
  contractor: Party;
  verifier: Party;
  totalUsdc: string;
  fundedUsdc: string;
  paidUsdc: string;
  createdAt: string;
  updatedAt: string;
  /** Registry policy hash the agreement was registered with. */
  policyHash?: Hex;
  /** Agreement end, unix seconds, as registered on Arc. */
  endsAt?: number;
  milestoneCount: number;
  milestonesPaid: number;
  policy: { packageId: string; registryObjectId: string; version: string };
  fundingTxHash?: Hex;
}

export interface AgreementEvent {
  id: string;
  agreementId: string;
  milestoneId?: string;
  type: EventType;
  actor: Hex;
  actorRole: Role;
  timestamp: string;
  txHash?: Hex;
  blockNumber?: number;
  logIndex?: number;
  attestationId?: string;
  data: {
    sequence: number;
    milestoneTitle?: string;
    amountUsdc?: string;
    verdict?: Verdict;
    blobIds?: string[];
    reason?: string;
    evidenceCommitment?: Hex;
  };
}

export interface AgreementDetail {
  agreement: Agreement;
  milestones: Milestone[];
  events: AgreementEvent[];
}

export interface AgreementDraft {
  title: string;
  description: string;
  contractor: { name: string; address: Hex; suiAddress?: string };
  verifier: { name: string; address: Hex; suiAddress?: string };
  milestones: { title: string; description: string; amountUsdc: string }[];
  evidenceEpochs: number;
}

export interface EvidenceUploadInput {
  file: File;
  epochs: number;
  onProgress?: (fraction: number) => void;
}

export interface EvidenceUploadResult {
  evidence: Evidence;
  agreementId: string;
  milestoneId: string;
  /** What the payee signs into submitEvidence on the registry. */
  evidenceHash: Hex;
  evidenceExpiresAt: number;
  /** Address the registry will accept the commit from. */
  expectedSigner: Hex;
}

/** What POST /api/agreements/draft returns for the payer to register with, unchanged. */
export interface DraftArtifacts {
  agreementId: Hex;
  policyHash: Hex;
  policyVersion: number;
  policyObjectId: string;
  amountsHash: Hex;
  /** Base units of the ERC-20 USDC (6 decimals), as strings. */
  amounts: string[];
  agreementEnd: number;
  termEpochs: number;
  flags: number;
  totalEscrow: string;
  payee: Hex;
  verifier: Hex;
}

/** The verifier's evaluation: a rule verdict plus the exact attestation payload to sign. */
export interface Evaluation {
  approved: boolean;
  action: 1 | 2;
  rule: unknown;
  /** Head of the chain-derived event history; the attestation id commits to it. */
  previousEventId: Hex | null;
  attestation: {
    eventId: Hex;
    agreementId: Hex;
    milestoneId: number;
    action: number;
    evidenceHash: Hex;
    policyHash: Hex;
    policyVersion: number;
    actionSequence: bigint;
    deadline: bigint;
  };
  expectedSigner: Hex;
}

export interface AttestationInput {
  verdict: Verdict;
  reason?: string;
  signature: Hex;
  typedDataDigest: Hex;
  txHash?: Hex;
}

export interface WalrusClock {
  currentEpoch: number;
  epochSeconds: number;
}

export interface ApiClient {
  readonly mode: "mock" | "http";
  listAgreements(): Promise<Agreement[]>;
  getAgreement(id: string): Promise<AgreementDetail>;
  createAgreement(draft: AgreementDraft): Promise<Agreement>;
  fundAgreement(id: string, input: { txHash?: Hex }): Promise<Agreement>;
  uploadEvidence(milestoneId: string, input: EvidenceUploadInput): Promise<EvidenceUploadResult>;
  submitMilestone(milestoneId: string, input: { txHash?: Hex }): Promise<Milestone>;
  /** Decrypt and evaluate the sealed evidence. The service returns the attestation preimage; it never signs. */
  evaluateMilestone(milestoneId: string): Promise<Evaluation>;
  /** Index an attestation the verifier already signed and sent. Mock mode records the verdict locally. */
  recordAttestation(milestoneId: string, input: AttestationInput): Promise<Milestone>;
  listEvents(agreementId?: string): Promise<AgreementEvent[]>;
  streamEvents(onEvent: (event: AgreementEvent) => void, onStatus?: (status: StreamStatus) => void): () => void;
  getAttestation(eventId: string): Promise<Attestation | null>;
  getWalrusClock(): Promise<WalrusClock>;
}

export type StreamStatus = "connecting" | "open" | "reconnecting" | "closed";

export class ApiError extends Error {
  code: string;
  status?: number;
  constructor(message: string, code = "api_error", status?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}
