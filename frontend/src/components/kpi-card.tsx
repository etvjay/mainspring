import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function KpiCard({
  label,
  value,
  emphasis = false,
  sub,
  icon: Icon,
  tone = "default",
  footer,
  className,
}: {
  label: string;
  value: React.ReactNode;
  /** The one number the screen is about; everything else supports it. */
  emphasis?: boolean;
  sub?: React.ReactNode;
  icon: LucideIcon;
  tone?: "default" | "gold" | "teal" | "danger" | "violet";
  footer?: React.ReactNode;
  className?: string;
}) {
  const iconTone = {
    default: "text-muted-foreground",
    gold: "text-[var(--gold)]",
    teal: "text-[var(--teal)]",
    danger: "text-[var(--danger)]",
    violet: "text-[var(--violet)]",
  }[tone];
  return (
    <div className={cn("group relative overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-5 hairline", className)}>
      <div className="flex items-start justify-between">
        <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
        <Icon className={cn("size-3.5", iconTone)} aria-hidden />
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span
          className={cn(
            "num font-medium leading-none text-foreground",
            emphasis ? "text-[44px] tracking-[-0.03em]" : "text-[24px] tracking-[-0.02em]",
          )}
        >
          {value}
        </span>
      </div>
      {sub ? <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{sub}</p> : null}
      {footer ? <div className="mt-4">{footer}</div> : null}
      <div
        className={cn(
          "pointer-events-none absolute -right-6 -top-10 size-24 rounded-full opacity-[0.07] blur-2xl transition-opacity group-hover:opacity-[0.13]",
          tone === "gold" && "bg-[var(--gold)]",
          tone === "teal" && "bg-[var(--teal)]",
          tone === "danger" && "bg-[var(--danger)]",
          tone === "violet" && "bg-[var(--violet)]",
          tone === "default" && "bg-white",
        )}
        aria-hidden
      />
    </div>
  );
}
