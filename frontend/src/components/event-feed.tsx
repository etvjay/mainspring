import { ExternalLink } from "lucide-react";
import type { AgreementEvent } from "@/lib/api/types";
import type { StreamStatus } from "@/lib/api/types";
import { EVENT_META, ROLE_LABEL } from "@/lib/domain";
import { explorerTx } from "@/config";
import { relativeTime, shortAddress } from "@/lib/format";
import { useEventSigners } from "@/hooks/use-event-signers";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/misc";
import { EmptyState, ErrorState } from "@/components/states";

const toneText: Record<string, string> = {
  gold: "text-[var(--gold)] border-[rgba(240,180,76,0.3)] bg-[rgba(240,180,76,0.1)]",
  teal: "text-[var(--teal)] border-[rgba(69,214,160,0.3)] bg-[rgba(69,214,160,0.1)]",
  violet: "text-[var(--violet)] border-[rgba(183,156,255,0.3)] bg-[rgba(183,156,255,0.1)]",
  danger: "text-[#ff9494] border-[rgba(255,112,112,0.3)] bg-[rgba(255,112,112,0.1)]",
  info: "text-[#9dbdff] border-[rgba(124,166,255,0.3)] bg-[rgba(124,166,255,0.1)]",
  muted: "text-muted-foreground border-[var(--line)] bg-[rgba(8,18,14,0.04)]",
};

export function StreamStatusChip({ status }: { status: StreamStatus }) {
  const tone =
    status === "open" ? "teal" : status === "reconnecting" || status === "connecting" ? "gold" : "danger";
  const label =
    status === "open" ? "Live" : status === "connecting" ? "Connecting" : status === "reconnecting" ? "Reconnecting" : "Offline";
  return (
    <Badge variant={tone}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          tone === "teal" ? "bg-[var(--teal)] animate-dot" : tone === "gold" ? "bg-[var(--gold)] animate-dot" : "bg-[var(--danger)]",
        )}
        aria-hidden
      />
      {label}
    </Badge>
  );
}

export function EventFeed({
  events,
  status,
  isLoading,
  error,
  onRetry,
  now,
  className,
  hideEmptyDescription,
  signingParties,
}: {
  events: AgreementEvent[];
  status: StreamStatus;
  isLoading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  now: number;
  className?: string;
  hideEmptyDescription?: boolean;
  /** Addresses the console knows as parties, so a relayed signature is visible as such. */
  signingParties?: string[];
}) {
  const signers = useEventSigners(events.map((event) => event.txHash));
  const isParty = (value?: string | null) =>
    Boolean(value && signingParties?.some((party) => party.toLowerCase() === value.toLowerCase()));
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Protocol events</span>
          <span className="font-mono text-[10px] text-[var(--muted-2)]">{events.length}</span>
          <span className="text-[10px] text-[var(--muted-2)]">indexed by the protocol service, senders read from Arc</span>
        </div>
        <StreamStatusChip status={status} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {isLoading ? (
          <div className="space-y-4 py-2">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="flex gap-3">
                <Skeleton className="size-6 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-2.5 w-2/3" />
                  <Skeleton className="h-2 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorState title="Event stream interrupted" message={error.message} onRetry={onRetry} />
        ) : events.length === 0 ? (
          <EmptyState
            title="No events yet"
            description={hideEmptyDescription ? undefined : "Registry events appear here the moment the contract emits them."}
          />
        ) : (
          <ol className="relative space-y-4">
            <span className="absolute bottom-2 left-[11px] top-2 w-px bg-[var(--line)]" aria-hidden />
            {events.map((event) => {
              const meta = EVENT_META[event.type];
              return (
                <li key={event.id} className="relative flex gap-3 animate-rise">
                  <span
                    className={cn(
                      "relative z-10 mt-0.5 flex size-[23px] shrink-0 items-center justify-center rounded-full border",
                      toneText[meta.tone],
                    )}
                    aria-hidden
                  >
                    <span className="size-1.5 rounded-full bg-current" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <p className="text-[12px] font-medium text-foreground">{meta.label}</p>
                      <span className="font-mono text-[10px] text-[var(--muted-2)]">{relativeTime(event.timestamp, now)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                      {event.data.milestoneTitle ? `${event.data.milestoneTitle}` : event.type === "AGREEMENT_CREATED" ? "Registry entry opened" : null}
                      {event.data.amountUsdc ? <span className="font-mono text-foreground/80"> · {Number(event.data.amountUsdc).toLocaleString("en-US")} USDC</span> : null}
                      {event.data.verdict === "REJECT" ? " · rejected" : null}
                    </p>
                    {event.data.evidenceCommitment || event.data.verdict || event.type === "PAYMENT_EXECUTED" ? (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {event.data.evidenceCommitment ? (
                          <span className="rounded border border-[var(--line)] bg-[rgba(8,18,14,0.04)] px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                            commitment {event.data.evidenceCommitment.slice(0, 10)}…
                          </span>
                        ) : null}
                        {event.data.verdict ? (
                          <span
                            className={cn(
                              "rounded border px-1.5 py-0.5 text-[9.5px]",
                              event.data.verdict === "APPROVE"
                                ? "border-[rgba(69,214,160,0.28)] bg-[rgba(69,214,160,0.08)] text-[#6fe3b6]"
                                : "border-[rgba(255,112,112,0.28)] bg-[rgba(255,112,112,0.08)] text-[#ff9494]",
                            )}
                          >
                            attestation {event.data.verdict.toLowerCase()}
                          </span>
                        ) : null}
                        {event.type === "PAYMENT_EXECUTED" ? (
                          <span className="rounded border border-[rgba(69,214,160,0.28)] bg-[rgba(69,214,160,0.08)] px-1.5 py-0.5 text-[9.5px] text-[#6fe3b6]">
                            receipt
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--muted-2)]">
                      <span>{ROLE_LABEL[event.actorRole]}</span>
                      {event.txHash && signers.data?.[event.txHash] ? (
                        <span className="inline-flex items-center gap-1">
                          <span>signed by</span>
                          <span className="font-mono text-foreground/80">{shortAddress(signers.data[event.txHash]!)}</span>
                          <span
                            className={cn(
                              "rounded border px-1 py-px text-[9px] uppercase tracking-[0.1em]",
                              isParty(signers.data[event.txHash])
                                ? "border-[rgba(69,214,160,0.3)] text-[#6fe3b6]"
                                : "border-[rgba(224,169,74,0.35)] text-[#e0a94a]",
                            )}
                          >
                            {isParty(signers.data[event.txHash]) ? "party key" : "service relay"}
                          </span>
                        </span>
                      ) : (
                        <span className="font-mono">{shortAddress(event.actor)}</span>
                      )}
                      {event.txHash ? (
                        <a
                          href={explorerTx(event.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded py-0.5 font-mono transition-colors hover:text-foreground"
                        >
                          receipt {event.txHash.slice(0, 8)}…
                          <ExternalLink className="size-2.5" aria-hidden />
                        </a>
                      ) : (
                        <span className="italic">simulated</span>
                      )}
                      {event.blockNumber ? <span className="font-mono">#{event.blockNumber}</span> : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
