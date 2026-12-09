import { Link } from "react-router-dom";
import { ArrowUpRight, FileText } from "lucide-react";
import type { Agreement, Milestone, Role } from "@/lib/api/types";
import { AgreementStateBadge } from "@/components/state-badge";
import { RoleChip } from "@/components/role-chip";
import { usdc, relativeTime } from "@/lib/format";
import { nextAction, progressOf, ROLE_LABEL } from "@/lib/domain";
import { cn } from "@/lib/utils";

const segmentTone: Record<Milestone["state"], string> = {
  LOCKED: "bg-white/10",
  OPEN: "bg-[var(--gold)]/70",
  SUBMITTED: "bg-[var(--violet)]/80",
  SETTLED: "bg-[var(--teal)]/80",
  REJECTED: "bg-[var(--danger)]/70",
  PAID: "bg-[var(--teal)]/80",
};

export function AgreementRow({
  agreement,
  stages,
  role,
  now,
}: {
  agreement: Agreement;
  stages: Milestone[];
  role: Role;
  now: number;
}) {
  const progress = progressOf(stages);
  const action = nextAction(agreement, stages);
  const evidenceCount = stages.reduce((sum, stage) => sum + stage.evidence.length, 0);
  const waitingOnYou = action.role === role && agreement.state === "ACTIVE";

  return (
    <Link
      to={`/app/agreements/${agreement.id}`}
      className={cn(
        "group relative block overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-4 transition-colors hover:border-[rgba(8,18,14,0.22)] hairline",
        waitingOnYou && "border-[rgba(240,180,76,0.28)]",
      )}
    >
      <div className="flex gap-4">
        <span
          className={cn(
            "w-[2px] shrink-0 self-stretch rounded-full",
            agreement.state === "ACTIVE" ? "bg-[var(--gold)]/60" : agreement.state === "COMPLETED" ? "bg-[var(--teal)]/50" : "bg-white/15",
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--muted-2)]">{agreement.code}</span>
              <AgreementStateBadge state={agreement.state} />
              {waitingOnYou ? (
                <span className="rounded border border-[rgba(240,180,76,0.3)] bg-[rgba(240,180,76,0.09)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-[#7a5008]">
                  your move
                </span>
              ) : null}
            </div>
            <div className="text-right">
              <p className="num text-[14px] text-foreground">{usdc(agreement.totalUsdc, { symbol: false })}</p>
              <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">escrow · usdc</p>
            </div>
          </div>

          <h3 className="mt-1.5 truncate text-[14px] font-medium tracking-[-0.01em] text-foreground">
            {agreement.title}
          </h3>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span className="truncate">{agreement.client.name}</span>
            <span className="text-[var(--muted-2)]" aria-hidden>
              →
            </span>
            <span className="truncate">{agreement.contractor.name}</span>
            <span className="text-[var(--muted-2)]" aria-hidden>
              ·
            </span>
            <span className="truncate">verified by {agreement.verifier.name}</span>
          </div>

          <div className="mt-3 flex items-center gap-3">
            <div className="flex h-1 flex-1 gap-1" aria-hidden>
              {stages.map((stage) => (
                <span key={stage.id} className={cn("flex-1 rounded-full", segmentTone[stage.state])} />
              ))}
              {stages.length === 0 ? <span className="flex-1 rounded-full bg-white/10" /> : null}
            </div>
            <span className="font-mono text-[10px] text-[var(--muted-2)]">
              {progress.paid}/{progress.total}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <RoleChip role={action.role} />
              <span className="text-[11px] text-muted-foreground">
                {action.label}
                <span className="text-[var(--muted-2)]"> · {ROLE_LABEL[action.role].toLowerCase()}</span>
              </span>
            </div>
            <div className="flex items-center gap-3 text-[10.5px] text-[var(--muted-2)]">
              <span className="inline-flex items-center gap-1">
                <FileText className="size-3" aria-hidden />
                {evidenceCount}
              </span>
              <span>{relativeTime(agreement.updatedAt, now)}</span>
              <ArrowUpRight className="size-3.5 text-[var(--muted-2)] transition-colors group-hover:text-foreground" aria-hidden />
            </div>
          </div>
        </div>
      </div>
    </Link>
  );
}
