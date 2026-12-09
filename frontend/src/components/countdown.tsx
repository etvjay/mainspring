import { Clock } from "lucide-react";
import { countdown } from "@/lib/format";
import { cn } from "@/lib/utils";

export function ExpiryCountdown({
  expiresAt,
  now,
  className,
  showIcon = true,
}: {
  expiresAt: Date;
  now: number;
  className?: string;
  showIcon?: boolean;
}) {
  const remaining = expiresAt.getTime() - now;
  const { text } = countdown(remaining);
  const tone =
    remaining <= 0 ? "text-[#ff9494]" : remaining < 2 * 86_400_000 ? "text-[#ff9494]" : remaining < 7 * 86_400_000 ? "text-[#f0c37c]" : "text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-1 font-mono text-[11px]", tone, className)}>
      {showIcon ? <Clock className="size-3" aria-hidden /> : null}
      {remaining <= 0 ? "expired" : `${text} left`}
    </span>
  );
}
