export type AgreementState = "DRAFT" | "ACTIVE" | "COMPLETED";
export type MilestoneState = "LOCKED" | "OPEN" | "SUBMITTED" | "PAID";
export type PartyRole = "CLIENT" | "CONTRACTOR" | "VERIFIER";
export type Verdict = "APPROVE" | "REJECT";
export type Hex = `0x${string}`;

/** uint8 enum in ReactiveEventRegistry. Registration creates LOCKED stages. */
export const STAGE_STATE = { LOCKED: 1, OPEN: 2, SUBMITTED: 3, PAID: 4 } as const;
export type StageStateCode = (typeof STAGE_STATE)[keyof typeof STAGE_STATE];

export const STAGE_STATE_LABEL: Record<string, MilestoneState> = {
  1: "LOCKED",
  2: "OPEN",
  3: "SUBMITTED",
  4: "PAID",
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

export interface EventAttestation {
  eventId: Hex;
  agreementId: Hex;
  milestoneId: number;
  action: ActionCode;
  evidenceHash: Hex;
  policyHash: Hex;
  policyVersion: number;
  actionSequence: bigint;
  deadline: bigint;
}

export interface AgreementTerms {
  title: string;
  agreementId: Hex;
  payer: Hex;
  payee: Hex;
  verifier: Hex;
  policyHash: Hex;
  policyVersion: number;
  stageCount: number;
  amountsHash: Hex;
  agreementEnd: bigint;
}

/** @deprecated use EventAttestation */
export type RegistryAttestation = EventAttestation;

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
