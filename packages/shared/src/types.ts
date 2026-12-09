export type AgreementState = "DRAFT" | "ACTIVE" | "COMPLETED";
export type MilestoneState = "LOCKED" | "OPEN" | "SUBMITTED" | "PAID";
export type PartyRole = "CLIENT" | "CONTRACTOR" | "VERIFIER";
export type Verdict = "APPROVE" | "REJECT";
export type Hex = `0x${string}`;

export interface EvidenceRef {
  blobId: string;
  expiryEpoch: number;
  evidenceCommitment: Hex;
}

export interface AttestationPayload {
  agreementId: Hex;
  milestoneId: Hex;
  evidenceCommitment: Hex;
  evidenceExpiryEpoch: bigint;
  verdict: 1 | 2;
  reason: string;
  nonce: bigint;
}
