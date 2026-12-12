import { ExternalLink, FileText, ShieldCheck } from "lucide-react";
import type { Evidence } from "@/lib/api/types";
import { walrusBlob } from "@/config";
import { formatBytes, formatDate } from "@/lib/format";
import { retentionNote, retentionView } from "@/lib/retention";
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
  // The registry's evidenceExpiresAt drives the countdown. The Walrus storage epoch is a different
  // counter (Walrus epochs, not the Sui epoch behind /api/walrus/clock) and is shown as detail only.
  const retention = retentionView(evidence, currentEpoch, now);
  const remainingDays = retention.expiresAt ? (retention.expiresAt.getTime() - now) / 86_400_000 : null;
  const status: Evidence["status"] =
    remainingDays === null ? "AVAILABLE" : remainingDays <= 0 ? "EXPIRED" : remainingDays <= 7 ? "EXPIRING" : "AVAILABLE";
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
            Walrus storage epoch {evidence.expiryEpoch}
          </span>
          {retention.expiresAt ? (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--muted-2)]">
              <Tooltip label="Unix seconds the registry stores as evidenceExpiresAt. It is validated on chain against the agreement end plus the dispute tail, so it is the retention floor this console counts down to.">
                <span>Expires {formatDate(retention.expiresAt.toISOString())}</span>
              </Tooltip>
              <span aria-hidden>·</span>
              <ExpiryCountdown expiresAt={retention.expiresAt} now={now} />
            </span>
          ) : (
            <span className="text-[10.5px] text-[var(--muted-2)]">Registry expiry not recorded yet</span>
          )}
        </div>
      </div>
      <p className="mt-2 border-t border-[var(--line)] pt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
        {retentionNote(retention)}
      </p>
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
