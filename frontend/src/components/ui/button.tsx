import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[13px] font-medium tracking-[-0.01em] transition-[background,color,border,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--gold)] text-[#171204] shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_8px_24px_-12px_rgba(240,180,76,0.5)] hover:bg-[#f6c35f]",
        secondary:
          "border border-[var(--line-strong)] bg-[rgba(8,18,14,0.045)] text-foreground hover:bg-[rgba(8,18,14,0.10)]",
        outline:
          "border border-[var(--line-strong)] bg-transparent text-foreground hover:border-white/25 hover:bg-[rgba(8,18,14,0.05)]",
        ghost: "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
        destructive:
          "border border-[rgba(255,112,112,0.28)] bg-[rgba(255,112,112,0.12)] text-[#a02a22] hover:bg-[rgba(255,112,112,0.2)]",
        link: "text-gold underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5",
        sm: "h-8 rounded-[7px] px-3 text-xs",
        xs: "h-7 rounded-md px-2 text-[11px]",
        lg: "h-11 px-5 text-sm",
        icon: "size-9",
        "icon-sm": "size-8 rounded-[7px]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
