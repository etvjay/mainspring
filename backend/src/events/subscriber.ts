import { ARC_CHAIN, REACTIVE_EVENT_REGISTRY_ABI, WALRUS_EVENTS } from "@mainspring/shared";
import type { Receipt } from "@mainspring/shared";
/**
 * Subscriber/relayer.
 *
 * - Sui cursor: (checkpoint, eventIndex) plus the resume token.
 * - Arc cursor: (chainId, blockNumber, logIndex).
 * - Receipt writeback is idempotent on the Arc eventId: one Walrus append per receipt, ever.
 * - Every poll is wrapped in bounded exponential-backoff retry so a dropped connection resumes.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { http, createPublicClient, decodeEventLog } from "viem";
import type { Abi, PublicClient } from "viem";
import type { ArcClient } from "../chain/arc.ts";
import { config } from "../config.ts";
import type { Store } from "../store/index.ts";
import { bus } from "../store/index.ts";
import type { WalrusStore } from "../walrus/uploader.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface SubscriberHealth {
  running: boolean;
  suiPolls: number;
  arcPolls: number;
  errors: number;
  lastError: string | null;
  receipts: number;
  lastSuiCheckpoint: string | null;
  lastArcBlock: number | null;
  cursors: unknown;
}

export class Subscriber {
  private running = false;
  private readonly sui: SuiGrpcClient;
  private readonly arcPub: PublicClient;
  private readonly stats = {
    suiPolls: 0,
    arcPolls: 0,
    errors: 0,
    lastError: null as string | null,
    receipts: 0,
    lastSuiCheckpoint: null as string | null,
    lastArcBlock: null as number | null,
  };

  constructor(
    private readonly deps: {
      arc: ArcClient;
      walrus: WalrusStore | null;
      store: Store;
      pollMs?: number;
    },
  ) {
    this.sui = new SuiGrpcClient({ network: "testnet", baseUrl: config.sui.rpc });
    this.arcPub = createPublicClient({
      chain: {
        id: ARC_CHAIN.id,
        name: ARC_CHAIN.name,
        nativeCurrency: ARC_CHAIN.nativeCurrency,
        rpcUrls: { default: { http: [config.arc.rpc] } },
      },
      transport: http(config.arc.rpc),
    }) as PublicClient;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loopSui();
    void this.loopArc();
  }

  stop(): void {
    this.running = false;
  }

  health(): SubscriberHealth {
    return { running: this.running, ...this.stats, cursors: this.deps.store.cursors() };
  }

  private async withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
    let delay = 500;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await fn();
      } catch (error) {
        this.stats.errors++;
        this.stats.lastError = `${label}: ${error instanceof Error ? error.message : String(error)}`;
        if (attempt === 4) throw error;
        await sleep(delay);
        delay *= 2;
      }
    }
    throw new Error("unreachable");
  }

  private async loopSui(): Promise<void> {
    while (this.running) {
      try {
        await this.withRetry(async () => {
          const cursor = this.deps.store.cursors().sui;
          const res = await this.sui.listEvents({
            filter: { eventType: `${WALRUS_EVENTS.packageId}${WALRUS_EVENTS.BlobCertified}` },
            limit: 20,
            order: "ascending",
            after: cursor?.cursorToken ?? null,
          });
          this.stats.suiPolls++;
          const events = res.events ?? [];
          if (events.length > 0) {
            const last = events.at(-1);
            const next = {
              cursorToken: res.endCursor ?? null,
              checkpoint: String(last?.checkpoint ?? "0"),
              eventIndex: Number(last?.eventIndex ?? 0),
            };
            this.deps.store.setCursors({ ...this.deps.store.cursors(), sui: next });
            this.stats.lastSuiCheckpoint = next.checkpoint;
            bus.emit("sui", { count: events.length, checkpoint: next.checkpoint });
          }
        }, "sui");
      } catch {
        /* the loop survives; health reports lastError */
      }
      await sleep(this.deps.pollMs ?? 1_500);
    }
  }

  private async loopArc(): Promise<void> {
    while (this.running) {
      try {
        await this.withRetry(async () => {
          const head = await this.arcPub.getBlockNumber();
          const cursor = this.deps.store.cursors().arc;
          const from = BigInt(cursor?.blockNumber ?? Number(head) - 5) + 1n;
          if (from > head) return;
          this.stats.arcPolls++;
          const logs = await this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: head });
          for (const log of logs) {
            let decoded: { eventName: string; args?: unknown };
            try {
              decoded = decodeEventLog({
                abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
                data: log.data,
                topics: log.topics,
              });
            } catch {
              continue;
            }
            if (decoded.eventName !== "ExecutionReceipt") continue;
            const args = decoded.args as unknown as {
              eventId: `0x${string}`;
              agreementId: `0x${string}`;
              milestoneId: number;
              action: number;
              evidenceHash: `0x${string}`;
              actionSequence: bigint;
              timestamp: bigint;
            };
            const receipt: Receipt = {
              eventId: args.eventId,
              agreementId: args.agreementId,
              milestoneId: Number(args.milestoneId),
              action: Number(args.action),
              evidenceHash: args.evidenceHash,
              actionSequence: Number(args.actionSequence),
              timestamp: Number(args.timestamp),
              blockNumber: Number(log.blockNumber),
              logIndex: Number(log.logIndex),
              txHash: log.transactionHash as `0x${string}`,
            };
            const appended = this.deps.store.appendReceipt(receipt);
            if (appended.applied) this.stats.receipts++;
            await this.writeBack(receipt);
          }
          this.deps.store.setCursors({
            ...this.deps.store.cursors(),
            arc: { chainId: ARC_CHAIN.id, blockNumber: Number(head), logIndex: 0 },
          });
          this.stats.lastArcBlock = Number(head);
        }, "arc");
      } catch {
        /* the loop survives; health reports lastError */
      }
      await sleep(this.deps.pollMs ?? 1_500);
    }
  }

  /** Receipt → Walrus record. Idempotent: replay is a no-op. */
  private async writeBack(receipt: Receipt): Promise<void> {
    if (!this.deps.walrus) return;
    if (this.deps.store.hasWriteback(receipt.eventId)) return;
    const record = {
      type: "execution-receipt",
      receipt,
      appendedAt: new Date().toISOString(),
    };
    try {
      const written = await this.deps.walrus.write(new TextEncoder().encode(JSON.stringify(record)), {
        epochs: 5,
      });
      this.deps.store.setWriteback(receipt.eventId, {
        blobId: written.blobId,
        blobObjectId: written.blobObjectId,
        endEpoch: written.endEpoch,
      });
      bus.emit("receipt-written", { eventId: receipt.eventId, blobId: written.blobId });
    } catch (error) {
      this.stats.errors++;
      this.stats.lastError = `writeback: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
}
