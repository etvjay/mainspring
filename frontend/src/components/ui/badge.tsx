import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-5 tracking-[0.01em] whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-[var(--line-strong)] bg-white/[0.05] text-foreground/90",
        gold: "border-[rgba(240,180,76,0.28)] bg-[rgba(240,180,76,0.1)] text-[#f3c473]",
        teal: "border-[rgba(69,214,160,0.25)] bg-[rgba(69,214,160,0.09)] text-[#6fe3b6]",
        violet: "border-[rgba(183,156,255,0.25)] bg-[rgba(183,156,255,0.1)] text-[#c9b6ff]",
        danger: "border-[rgba(255,112,112,0.28)] bg-[rgba(255,112,112,0.1)] text-[#ff9494]",
        info: "border-[rgba(124,166,255,0.26)] bg-[rgba(124,166,255,0.1)] text-[#9dbdff]",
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
