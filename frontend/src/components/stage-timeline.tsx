import { Link } from "react-router-dom";
import { ArrowRight, Check, Clock, FileText, Lock } from "lucide-react";
import type { Agreement, Milestone, Role } from "@/lib/api/types";
import { StageStateBadge } from "@/components/state-badge";
import { usdc, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

function actionFor(stage: Milestone, role: Role, agreementId: string) {
  if (stage.state === "SUBMITTED") {
    return {
      label: role === "VERIFIER" ? "Review evidence" : "View review",
      to: `/app/agreements/${agreementId}/stages/${stage.index}/verify`,
      primary: role === "VERIFIER",
    };
  }
  if (stage.state === "OPEN") {
    return {
      label: role === "CONTRACTOR" ? "Upload evidence" : "View stage",
      to:
        role === "CONTRACTOR" && !stage.evidence.length
          ? `/app/agreements/${agreementId}/stages/${stage.index}/evidence`
          : `/app/agreements/${agreementId}/stages/${stage.index}`,
      primary: role === "CONTRACTOR",
    };
  }
  return { label: "Open", to: `/app/agreements/${agreementId}/stages/${stage.index}`, primary: false };
}

export function StageTimeline({
  agreement,
  stages,
  role,
  className,
}: {
  agreement: Agreement;
  stages: Milestone[];
  role: Role;
  className?: string;
}) {
  return (
    <ol className={cn("relative", className)}>
      <span className="absolute bottom-6 left-[15px] top-6 w-px bg-[var(--line)]" aria-hidden />
      {stages.map((stage, index) => {
        const action = actionFor(stage, role, agreement.id);
        const paid = stage.state === "PAID";
        const submitted = stage.state === "SUBMITTED";
        return (
          <li key={stage.id} className="relative pb-3 last:pb-0">
            <div className="flex gap-4 rounded-xl border border-transparent p-3 transition-colors hover:border-[var(--line)] hover:bg-[rgba(8,18,14,0.03)]">
              <div
                className={cn(
                  "relative z-10 mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium",
                  paid
                    ? "border-[rgba(69,214,160,0.35)] bg-[rgba(69,214,160,0.12)] text-[var(--teal)]"
                    : submitted
                      ? "border-[rgba(183,156,255,0.4)] bg-[rgba(183,156,255,0.12)] text-[var(--violet)]"
                      : stage.state === "OPEN"
                        ? "border-[rgba(240,180,76,0.4)] bg-[rgba(240,180,76,0.12)] text-[var(--gold)]"
                        : "border-[var(--line-strong)] bg-[var(--panel-inset)] text-[var(--muted-2)]",
                )}
              >
                {paid ? <Check className="size-3.5" aria-hidden /> : submitted ? <Clock className="size-3.5" aria-hidden /> : stage.state === "LOCKED" ? <Lock className="size-3" aria-hidden /> : String(index + 1).padStart(2, "0")}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/app/agreements/${agreement.id}/stages/${stage.index}`}
                        className="text-[13.5px] font-medium text-foreground transition-colors hover:text-[var(--gold)]"
                      >
                        {stage.title}
                      </Link>
                      <StageStateBadge state={stage.state} />
                    </div>
                    <p className="mt-1 line-clamp-1 max-w-xl text-[11.5px] leading-relaxed text-muted-foreground">
                      {stage.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[13px] text-foreground">{usdc(stage.amountUsdc, { symbol: false })}</p>
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--muted-2)]">USDC</p>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--muted-2)]">
                  {stage.dueAt ? <span>Due {formatDate(stage.dueAt)}</span> : null}
                  <span className="inline-flex items-center gap-1">
                    <FileText className="size-3" aria-hidden />
                    {stage.evidence.length} sealed file{stage.evidence.length === 1 ? "" : "s"}
                  </span>
                  {stage.submittedAt ? <span>Submitted {formatDate(stage.submittedAt)}</span> : null}
                  {stage.rejectionReason ? <span className="text-[#a02a22]">Rejected: {stage.rejectionReason}</span> : null}
                  {stage.paymentTxHash ? <span className="font-mono">receipt {stage.paymentTxHash.slice(0, 8)}…</span> : null}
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
