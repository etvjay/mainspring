import { useBlockNumber, useGasPrice } from "wagmi";
import { formatGwei } from "viem";
import { useWalrusClock } from "@/hooks/use-api";
import { ARC, REGISTRY_ADDRESS, registryConfigured } from "@/config";
import { shortAddress } from "@/lib/format";
import { StreamStatusChip } from "@/components/event-feed";
import { Skeleton } from "@/components/ui/misc";
import type { StreamStatus } from "@/lib/api/types";

export function SystemStrip({ status, eventCount }: { status: StreamStatus; eventCount: number }) {
  const block = useBlockNumber({ watch: true });
  const gas = useGasPrice();
  const clock = useWalrusClock();

  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-[var(--line)] bg-[var(--panel-inset)] px-4 py-2.5">
      <div className="flex items-center gap-2">
        <span className="size-1.5 rounded-full bg-[var(--teal)] animate-dot" aria-hidden />
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted-2)]">Arc</span>
        {block.isLoading ? (
          <Skeleton className="h-3 w-14" />
        ) : (
          <span className="num text-[11.5px] text-foreground">#{Number(block.data ?? 0).toLocaleString("en-US")}</span>
        )}
      </div>
      <span className="hidden h-3 w-px bg-[var(--line-strong)] sm:block" aria-hidden />
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted-2)]">Gas</span>
        <span className="num text-[11.5px] text-foreground">
          {gas.data ? `${formatGwei(gas.data).slice(0, 5)} gwei` : "—"}
        </span>
      </div>
      <span className="hidden h-3 w-px bg-[var(--line-strong)] sm:block" aria-hidden />
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted-2)]">Walrus</span>
        <span className="num text-[11.5px] text-foreground">{clock.data ? `epoch ${clock.data.currentEpoch}` : "—"}</span>
      </div>
      <span className="hidden h-3 w-px bg-[var(--line-strong)] sm:block" aria-hidden />
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted-2)]">Indexer</span>
        <span className="num text-[11.5px] text-foreground">{eventCount} events</span>
        <StreamStatusChip status={status} />
      </div>
      <div className="ml-auto flex items-center gap-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted-2)]">Registry</span>
        {registryConfigured ? (
          <span className="font-mono text-[11px] text-foreground">{shortAddress(REGISTRY_ADDRESS)}</span>
        ) : (
          <span className="rounded border border-[rgba(240,180,76,0.3)] bg-[rgba(240,180,76,0.08)] px-1.5 py-0.5 text-[10px] text-[#7a5008]">
            writes simulated
          </span>
        )}
        <span className="hidden font-mono text-[10px] text-[var(--muted-2)] md:inline">chain {ARC.id}</span>
      </div>
    </div>
  );
}
