import { toUnixSeconds } from "@mainspring/shared";
import { WALRUS } from "@/config";
import type { Agreement, AgreementEvent, Evidence, Milestone, Role } from "@/lib/api/types";

export const ROLE_LABEL: Record<Role, string> = {
  CLIENT: "Client",
  CONTRACTOR: "Contractor",
  VERIFIER: "Verifier",
};

export const EVENT_META: Record<
  AgreementEvent["type"],
  { label: string; tone: "gold" | "teal" | "danger" | "info" | "violet" | "muted" }
> = {
  AGREEMENT_CREATED: { label: "Agreement drafted", tone: "muted" },
  AGREEMENT_SIGNED: { label: "Agreement signed", tone: "info" },
  AGREEMENT_FUNDED: { label: "Escrow funded", tone: "gold" },
  MILESTONE_SUBMITTED: { label: "Evidence submitted", tone: "violet" },
  MILESTONE_VERIFIED: { label: "Stage verified", tone: "info" },
  MILESTONE_REJECTED: { label: "Stage rejected", tone: "danger" },
  PAYMENT_EXECUTED: { label: "Payment released", tone: "teal" },
  AGREEMENT_ADVANCED: { label: "Agreement advanced", tone: "muted" },
  AGREEMENT_COMPLETED: { label: "Agreement completed", tone: "teal" },
};

export function waitingOn(milestones: Milestone[]): Role | null {
  const submitted = milestones.find((m) => m.state === "SUBMITTED");
  if (submitted) return "VERIFIER";
  const open = milestones.find((m) => m.state === "OPEN");
  if (open) return "CONTRACTOR";
  return null;
}

export function nextAction(
  agreement: Agreement,
  milestones: Milestone[],
): { role: Role; label: string; detail: string; milestoneId?: string } {
  if (agreement.state === "DRAFT") {
    const unsigned = [agreement.client, agreement.contractor].find((p) => !p.signedAt);
    return {
      role: unsigned?.role ?? "CLIENT",
      label: unsigned ? `Awaiting ${ROLE_LABEL[unsigned.role].toLowerCase()} signature` : "Fund escrow",
      detail: unsigned ? "Counter-signature required" : "Escrow is unfunded",
    };
  }
  if (agreement.state === "COMPLETED") {
    return { role: "CLIENT", label: "Settled in full", detail: "Every milestone has been paid" };
  }
  const submitted = milestones.find((m) => m.state === "SUBMITTED");
  if (submitted) {
    return {
      role: "VERIFIER",
      label: "Verifier review",
      detail: submitted.title,
      milestoneId: submitted.id,
    };
  }
  const open = milestones.find((m) => m.state === "OPEN");
  if (open) {
    return {
      role: "CONTRACTOR",
      label: "Evidence due",
      detail: open.title,
      milestoneId: open.id,
    };
  }
  return { role: "CLIENT", label: "Escrow funded", detail: "Waiting on the next milestone" };
}

export function progressOf(milestones: Milestone[]) {
  const paid = milestones.filter((m) => m.state === "PAID").length;
  return { paid, total: milestones.length, ratio: milestones.length ? paid / milestones.length : 0 };
}

/**
 * Evidence that is within seven days of its retention floor. The registry's evidenceExpiresAt is the
 * clock; the Walrus storage epoch is only a fallback for records the index has no registry expiry for
 * (sample data), never a second opinion on the same row.
 */
export function evidenceAtRisk(milestones: Milestone[], currentEpoch: number, now = Date.now()) {
  const rows = milestones.flatMap((m) => m.evidence.map((e) => ({ stage: m, evidence: e })));
  const millisLeft = (evidence: Evidence) =>
    evidence.retentionExpiresAt ? toUnixSeconds(evidence.retentionExpiresAt) * 1000 - now : null;
  const epochLeft = (evidence: Evidence) => (evidence.expiryEpoch - currentEpoch) * WALRUS.epochSeconds * 1000;
  return rows
    .filter(({ evidence }) => (millisLeft(evidence) ?? epochLeft(evidence)) <= 7 * 86_400_000)
    .sort((a, b) => (millisLeft(a.evidence) ?? epochLeft(a.evidence)) - (millisLeft(b.evidence) ?? epochLeft(b.evidence)));
}

export function totalEvidence(milestones: Milestone[]) {
  return milestones.reduce((sum, m) => sum + m.evidence.length, 0);
}

export function counterparty(agreement: Agreement, as: Role) {
  if (as === "CLIENT") return agreement.contractor;
  return agreement.client;
}

export function roleAddress(agreement: Agreement, role: Role) {
  return { CLIENT: agreement.client, CONTRACTOR: agreement.contractor, VERIFIER: agreement.verifier }[
    role
  ].address;
}

export function shortTitle(title: string, max = 60) {
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}
