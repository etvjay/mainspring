import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

export function CopyButton({
  value,
  label = "Copy",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Tooltip label={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        className={cn("shrink-0 text-[var(--muted-2)] hover:text-foreground", className)}
        onClick={async (event) => {
          event.preventDefault();
          event.stopPropagation();
          const ok = await copyText(value);
          if (!ok) {
            toast.error("Could not access the clipboard");
            return;
          }
          setCopied(true);
          toast.success("Copied to clipboard");
          setTimeout(() => setCopied(false), 1400);
        }}
      >
        {copied ? <Check className="size-3.5 text-[var(--teal)]" /> : <Copy className="size-3.5" />}
      </Button>
    </Tooltip>
  );
}
