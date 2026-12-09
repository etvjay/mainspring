import { Building2, ShieldCheck, Wrench } from "lucide-react";
import type { Role } from "@/lib/api/types";
import { usePersona } from "@/hooks/persona";
import { cn } from "@/lib/utils";

const PERSONAS: { role: Role; label: string; icon: typeof Building2 }[] = [
  { role: "CLIENT", label: "Client", icon: Building2 },
  { role: "CONTRACTOR", label: "Contractor", icon: Wrench },
  { role: "VERIFIER", label: "Verifier", icon: ShieldCheck },
];

export function PersonaSwitcher({ compact = false }: { compact?: boolean }) {
  const { role, setRole } = usePersona();
  return (
    <div className={cn("grid grid-cols-3 gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-1", compact && "w-full")}>
      {PERSONAS.map((persona) => {
        const active = role === persona.role;
        const Icon = persona.icon;
        return (
          <button
            key={persona.role}
            type="button"
            aria-pressed={active}
            onClick={() => setRole(persona.role)}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-1 rounded-md px-1 py-2 text-[10px] font-medium transition-colors",
              active
                ? "bg-white/[0.08] text-foreground shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                : "text-[var(--muted-2)] hover:bg-[rgba(8,18,14,0.04)] hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            {persona.label}
          </button>
        );
      })}
    </div>
  );
}
