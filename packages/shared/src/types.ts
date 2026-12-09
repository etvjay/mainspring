export type AgreementState = "DRAFT" | "ACTIVE" | "COMPLETED";
export type MilestoneState = "LOCKED" | "OPEN" | "SUBMITTED" | "PAID";
export type PartyRole = "CLIENT" | "CONTRACTOR" | "VERIFIER";
export type Verdict = "APPROVE" | "REJECT";
export type Hex = `0x${string}`;

/** uint8 enum in ReactiveEventRegistry. */
export const STAGE_STATE = { LOCKED: 0, OPEN: 1, SUBMITTED: 2, PAID: 3 } as const;
export type StageStateCode = (typeof STAGE_STATE)[keyof typeof STAGE_STATE];

export const STAGE_STATE_LABEL: Record<StageStateCode, MilestoneState> = {
  0: "LOCKED",
  1: "OPEN",
  2: "SUBMITTED",
  3: "PAID",
};

export const ACTION = { APPROVE: 1, REJECT: 2 } as const;
export type ActionCode = (typeof ACTION)[keyof typeof ACTION];

/** Policy.flags bit 1: settle on approval. Without it, an approval records only. */
export const FLAG_RELEASE_ON_APPROVAL = 1;

export interface RegistryPolicy {
  policyHash: Hex;
  policyVersion: number;
  termEpochs: number;
  agreementEnd: number;
  flags: number;
  amounts: bigint[];
}

export interface RegistryAttestation {
  eventId: Hex;
  agreementId: Hex;
  milestoneId: number;
  action: ActionCode;
  evidenceHash: Hex;
  actionSequence: bigint;
  deadline: bigint;
}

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
}

export interface RegistryStage {
  state: StageStateCode;
  amount: bigint;
  evidenceHash: Hex;
  evidenceExpiresAt: number;
  submittedAt: number;
}
