import type { AgreementState, EvidenceStatus, MilestoneState } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Tone = "gold" | "teal" | "violet" | "danger" | "info" | "muted";

const agreementTone: Record<AgreementState, Tone> = {
  DRAFT: "muted",
  ACTIVE: "gold",
  COMPLETED: "teal",
};

const milestoneTone: Record<MilestoneState, Tone> = {
  LOCKED: "muted",
  OPEN: "gold",
  SUBMITTED: "violet",
  SETTLED: "teal",
  REJECTED: "danger",
  PAID: "teal",
};

const evidenceTone: Record<EvidenceStatus, Tone> = {
  AVAILABLE: "teal",
  EXPIRING: "gold",
  EXPIRED: "danger",
};

export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  const color = {
    gold: "bg-[var(--gold)]",
    teal: "bg-[var(--teal)]",
    violet: "bg-[var(--violet)]",
    danger: "bg-[var(--danger)]",
    info: "bg-[var(--info)]",
    muted: "bg-[#5f6879]",
  }[tone];
  return <span className={cn("size-1.5 shrink-0 rounded-full", color, pulse && "animate-dot")} aria-hidden />;
}

export function AgreementStateBadge({ state }: { state: AgreementState }) {
  return (
    <Badge variant={agreementTone[state]}>
      <Dot tone={agreementTone[state]} pulse={state === "ACTIVE"} />
      {state === "ACTIVE" ? "Active" : state === "DRAFT" ? "Draft" : "Completed"}
    </Badge>
  );
}

const stageLabel: Record<MilestoneState, string> = {
  LOCKED: "Locked",
  OPEN: "Open",
  SUBMITTED: "In review",
  SETTLED: "Settled",
  REJECTED: "Rejected",
  PAID: "Paid",
};

export function StageStateBadge({ state }: { state: MilestoneState }) {
  return (
    <Badge variant={milestoneTone[state]}>
      <Dot tone={milestoneTone[state]} pulse={state === "SUBMITTED"} />
      {stageLabel[state]}
    </Badge>
  );
}

export function EvidenceStatusBadge({ status }: { status: EvidenceStatus }) {
  return (
    <Badge variant={evidenceTone[status]}>
      {status === "AVAILABLE" ? "Sealed" : status === "EXPIRING" ? "Expiring" : "Expired"}
    </Badge>
  );
}

export function ToneBadge({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge variant={tone} className={className}>
      {children}
    </Badge>
  );
}

export function toneForEvent(tone: "gold" | "teal" | "danger" | "info" | "violet" | "muted"): Tone {
  return tone;
}
