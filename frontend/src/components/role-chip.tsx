import { Building2, ShieldCheck, Wrench } from "lucide-react";
import type { Role } from "@/lib/api/types";
import { ROLE_LABEL } from "@/lib/domain";
import { cn } from "@/lib/utils";

const ICON = { CLIENT: Building2, CONTRACTOR: Wrench, VERIFIER: ShieldCheck };
const TONE = {
  CLIENT: "border-[rgba(124,166,255,0.22)] bg-[rgba(124,166,255,0.08)] text-[#9dbdff]",
  CONTRACTOR: "border-[rgba(240,180,76,0.22)] bg-[rgba(240,180,76,0.08)] text-[#f0c37c]",
  VERIFIER: "border-[rgba(183,156,255,0.22)] bg-[rgba(183,156,255,0.08)] text-[#c9b6ff]",
};

export function RoleChip({ role, className }: { role: Role; className?: string }) {
  const Icon = ICON[role];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-4",
        TONE[role],
        className,
      )}
    >
      <Icon className="size-2.5" aria-hidden />
      {ROLE_LABEL[role]}
    </span>
  );
}

export function Avatar({ name, role, className }: { name: string; role: Role; className?: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] tracking-tight",
        TONE[role],
        className,
      )}
      aria-hidden
    >
      {initials}
    </span>
  );
}
