import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      className={cn(
        "flex h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--panel-inset)] px-3 text-[13px] text-foreground placeholder:text-[var(--muted-2)] transition-colors focus-visible:border-[rgba(240,180,76,0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(240,180,76,0.18)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-[84px] w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[var(--panel-inset)] px-3 py-2.5 text-[13px] leading-relaxed text-foreground placeholder:text-[var(--muted-2)] transition-colors focus-visible:border-[rgba(240,180,76,0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(240,180,76,0.18)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      className={cn("text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Input, Textarea, Label };
