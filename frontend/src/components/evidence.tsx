import { ExternalLink, FileText, ShieldCheck } from "lucide-react";
import type { Evidence } from "@/lib/api/types";
import { walrusBlob } from "@/config";
import { epochExpiry, formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CopyButton } from "@/components/copy-button";
import { ExpiryCountdown } from "@/components/countdown";
import { EvidenceStatusBadge } from "@/components/state-badge";
import { Tooltip } from "@/components/ui/misc";

export function EvidenceRow({
  evidence,
  currentEpoch,
  now,
  className,
}: {
  evidence: Evidence;
  currentEpoch: number;
  now: number;
  className?: string;
}) {
  const { expiresAt, remainingEpochs } = epochExpiry(evidence.expiryEpoch, currentEpoch);
  const status: Evidence["status"] = remainingEpochs <= 0 ? "EXPIRED" : remainingEpochs <= 7 ? "EXPIRING" : "AVAILABLE";
  return (
    <div className={cn("rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3.5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-[var(--line)] bg-[rgba(8,18,14,0.04)]">
            <FileText className="size-3.5 text-muted-foreground" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[12.5px] font-medium text-foreground">{evidence.fileName}</p>
            <p className="mt-0.5 text-[10.5px] text-[var(--muted-2)]">
              {formatBytes(evidence.sizeBytes)} · sealed {new Date(evidence.uploadedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}
            </p>
          </div>
        </div>
        <EvidenceStatusBadge status={status} />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2.5">
        <div className="flex min-w-0 items-center gap-1">
          <ShieldCheck className="size-3 shrink-0 text-[var(--violet)]" aria-hidden />
          <Tooltip label="Walrus blob id. Fetch it through an aggregator; the bytes are ciphertext.">
            <span className="max-w-[190px] truncate font-mono text-[10.5px] text-muted-foreground sm:max-w-[260px]">
              {evidence.blobId}
            </span>
          </Tooltip>
          <CopyButton value={evidence.blobId} label="Copy blobId" />
          <a
            href={walrusBlob(evidence.blobId)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded px-1 py-1 text-[10.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Walrus
            <ExternalLink className="size-2.5" aria-hidden />
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono text-[10.5px] text-[var(--muted-2)]">
            epoch {evidence.expiryEpoch} · {remainingEpochs} left
          </span>
          <ExpiryCountdown expiresAt={expiresAt} now={now} />
        </div>
      </div>
    </div>
  );
}

export function EvidenceCommitment({ value }: { value: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-[10.5px] text-muted-foreground">{value.slice(0, 10)}…{value.slice(-8)}</span>
      <CopyButton value={value} label="Copy evidence commitment" />
    </div>
  );
}
