import { Link } from "react-router-dom";
import { ArrowRight, Check, Clock, FileText, Lock } from "lucide-react";
import type { Agreement, Milestone, Role } from "@/lib/api/types";
import { MilestoneStateBadge } from "@/components/state-badge";
import { usdc, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

function actionFor(milestone: Milestone, role: Role, agreementId: string) {
  if (milestone.state === "SUBMITTED") {
    return {
      label: role === "VERIFIER" ? "Review evidence" : "View review",
      to: `/agreements/${agreementId}/milestones/${milestone.id}/verify`,
      primary: role === "VERIFIER",
    };
  }
  if (milestone.state === "OPEN") {
    return {
      label: role === "CONTRACTOR" ? "Upload evidence" : "View milestone",
      to:
        role === "CONTRACTOR" && !milestone.evidence.length
          ? `/agreements/${agreementId}/milestones/${milestone.id}/evidence`
          : `/agreements/${agreementId}/milestones/${milestone.id}`,
      primary: role === "CONTRACTOR",
    };
  }
  return { label: "Open", to: `/agreements/${agreementId}/milestones/${milestone.id}`, primary: false };
}

export function MilestoneTimeline({
  agreement,
  milestones,
  role,
  className,
}: {
  agreement: Agreement;
  milestones: Milestone[];
  role: Role;
  className?: string;
}) {
  return (
    <ol className={cn("relative", className)}>
      <span className="absolute bottom-6 left-[15px] top-6 w-px bg-[var(--line)]" aria-hidden />
      {milestones.map((milestone, index) => {
        const action = actionFor(milestone, role, agreement.id);
        const paid = milestone.state === "PAID";
        const submitted = milestone.state === "SUBMITTED";
        return (
          <li key={milestone.id} className="relative pb-3 last:pb-0">
            <div className="flex gap-4 rounded-xl border border-transparent p-3 transition-colors hover:border-[var(--line)] hover:bg-white/[0.02]">
              <div
                className={cn(
                  "relative z-10 mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium",
                  paid
                    ? "border-[rgba(69,214,160,0.35)] bg-[rgba(69,214,160,0.12)] text-[var(--teal)]"
                    : submitted
                      ? "border-[rgba(183,156,255,0.4)] bg-[rgba(183,156,255,0.12)] text-[var(--violet)]"
                      : milestone.state === "OPEN"
                        ? "border-[rgba(240,180,76,0.4)] bg-[rgba(240,180,76,0.12)] text-[var(--gold)]"
                        : "border-[var(--line-strong)] bg-[#0a0c10] text-[var(--muted-2)]",
                )}
              >
                {paid ? <Check className="size-3.5" aria-hidden /> : submitted ? <Clock className="size-3.5" aria-hidden /> : milestone.state === "LOCKED" ? <Lock className="size-3" aria-hidden /> : String(index + 1).padStart(2, "0")}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/agreements/${agreement.id}/milestones/${milestone.id}`}
                        className="text-[13.5px] font-medium text-foreground transition-colors hover:text-[var(--gold)]"
                      >
                        {milestone.title}
                      </Link>
                      <MilestoneStateBadge state={milestone.state} />
                    </div>
                    <p className="mt-1 line-clamp-1 max-w-xl text-[11.5px] leading-relaxed text-muted-foreground">
                      {milestone.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[13px] text-foreground">{usdc(milestone.amountUsdc, { symbol: false })}</p>
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--muted-2)]">USDC</p>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--muted-2)]">
                  {milestone.dueAt ? <span>Due {formatDate(milestone.dueAt)}</span> : null}
                  <span className="inline-flex items-center gap-1">
                    <FileText className="size-3" aria-hidden />
                    {milestone.evidence.length} sealed file{milestone.evidence.length === 1 ? "" : "s"}
                  </span>
                  {milestone.submittedAt ? <span>Submitted {formatDate(milestone.submittedAt)}</span> : null}
                  {milestone.rejectionReason ? <span className="text-[#ff9494]">Rejected: {milestone.rejectionReason}</span> : null}
                  {milestone.paymentTxHash ? <span className="font-mono">paid {milestone.paymentTxHash.slice(0, 8)}…</span> : null}
                  <Link
                    to={action.to}
                    className={cn(
                      "ml-auto inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium transition-colors",
                      action.primary ? "text-[var(--gold)] hover:text-[#f6c35f]" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {action.label}
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
