import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-5 tracking-[0.01em] whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-[var(--line-strong)] bg-white/[0.05] text-foreground/90",
        gold: "border-[rgba(184,122,18,0.3)] bg-[rgba(184,122,18,0.1)] text-[#7a5008]",
        teal: "border-[rgba(69,214,160,0.25)] bg-[rgba(69,214,160,0.09)] text-[#0f6b3f]",
        violet: "border-[rgba(183,156,255,0.25)] bg-[rgba(183,156,255,0.1)] text-[#553ba0]",
        danger: "border-[rgba(255,112,112,0.28)] bg-[rgba(255,112,112,0.1)] text-[#a02a22]",
        info: "border-[rgba(124,166,255,0.26)] bg-[rgba(124,166,255,0.1)] text-[#2a4f9e]",
        muted: "border-[var(--line)] bg-transparent text-muted-foreground",
        outline: "border-[var(--line-strong)] bg-transparent text-muted-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
