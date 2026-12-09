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
import { writeReceiptWithRetry } from "./receipt-writeback.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface SubscriberHealth {
  running: boolean;
  suiPolls: number;
  arcPolls: number;
  errors: number;
  lastError: string | null;
  receipts: number;
  /** Receipts indexed but never written to Walrus — the queue the passive retry works through. */
  pendingWritebacks: number;
  writebackRetries: number;
  lastSuiCheckpoint: string | null;
  lastArcBlock: number | null;
  cursors: unknown;
}

export class Subscriber {
  private running = false;
  /** Bounded windows for the Arc backfill: start small, widen on success, shrink on a refusal. */
  private arcChunk = 2_000;
  private readonly arcChunkMax = 50_000;
  private readonly sui: SuiGrpcClient;
  private readonly arcPub: PublicClient;
  private readonly stats = {
    suiPolls: 0,
    arcPolls: 0,
    errors: 0,
    lastError: null as string | null,
    receipts: 0,
    writebackRetries: 0,
    lastSuiCheckpoint: null as string | null,
    lastArcBlock: null as number | null,
  };

  constructor(
    private readonly deps: {
      arc: ArcClient;
      walrus: WalrusStore | null;
      store: Store;
      pollMs?: number;
      writebackRetryMs?: number;
      /** Overridable so a test can drive the backfill against a fake RPC. */
      arcPub?: PublicClient;
    },
  ) {
    this.sui = new SuiGrpcClient({ network: "testnet", baseUrl: config.sui.rpc });
    this.arcPub =
      deps.arcPub ??
      (createPublicClient({
        chain: {
          id: ARC_CHAIN.id,
          name: ARC_CHAIN.name,
          nativeCurrency: ARC_CHAIN.nativeCurrency,
          rpcUrls: { default: { http: [config.arc.rpc] } },
        },
        transport: http(config.arc.rpc),
      }) as PublicClient);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loopSui();
    void this.loopArc();
    void this.loopWritebacks();
  }

  stop(): void {
    this.running = false;
  }

  health(): SubscriberHealth {
    return {
      running: this.running,
      ...this.stats,
      pendingWritebacks: this.pendingWritebacks().length,
      cursors: this.deps.store.cursors(),
    };
  }

  /** Receipts that were indexed but whose blob never landed. */
  private pendingWritebacks(): Receipt[] {
    return this.deps.store.receipts().filter((receipt) => !this.deps.store.hasWriteback(receipt.eventId));
  }

  /**
   * Write back receipts a previous attempt left behind — an unfunded writer, a publisher window, a
   * restarted process. Idempotent on the Arc eventId, bounded per pass, and it never throws, so a queue
   * that cannot drain stays a reported number instead of a crash. Runs once at start and then on the
   * configured interval.
   */
  async retryPendingWritebacks(limit = 5): Promise<{ attempted: number; written: number }> {
    const pending = this.pendingWritebacks().slice(0, limit);
    let written = 0;
    for (const receipt of pending) {
      this.stats.writebackRetries++;
      const result = await writeReceiptWithRetry(this.deps, receipt, { attempts: 2 });
      if (result.ok) written++;
      else {
        this.stats.errors++;
        this.stats.lastError = `writeback retry: ${result.error}`;
      }
    }
    return { attempted: pending.length, written };
  }

  private async loopWritebacks(): Promise<void> {
    const interval = this.deps.writebackRetryMs ?? 60_000;
    await this.retryPendingWritebacks();
    while (this.running) {
      await sleep(interval);
      if (!this.running) return;
      try {
        await this.retryPendingWritebacks();
      } catch {
        /* the queue is reported through health; the loop survives */
      }
    }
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

  /**
   * One Arc pass. The whole range is fetched in bounded windows instead of a single `getLogs` call, because
   * a public RPC refuses a large range outright ("requested range too large") — and that used to be swallowed
   * while the cursor advanced anyway, silently losing every event in the gap. Each window is applied and its
   * cursor persisted before the next one starts, so a crash mid-backfill resumes rather than restarts.
   */
  async pollArc(maxChunks = 50): Promise<{ applied: number; chunks: number; caughtUp: boolean }> {
    const head = await this.arcPub.getBlockNumber();
    const cursor = this.deps.store.cursors().arc;
    const start = BigInt(cursor?.blockNumber ?? Number(head) - 5) + 1n;
    if (start > head) return { applied: 0, chunks: 0, caughtUp: true };

    this.stats.arcPolls++;
    let from = start;
    let applied = 0;
    let chunks = 0;

    // Bounded per pass: a long gap resumes next poll instead of holding the loop for thousands of calls.
    while (from <= head && chunks < maxChunks) {
      const to = from + BigInt(this.arcChunk) - 1n > head ? head : from + BigInt(this.arcChunk) - 1n;
      let logs: Awaited<ReturnType<PublicClient["getLogs"]>>;
      try {
        logs = await this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: to });
      } catch (error) {
        // Shrink and stop: the next pass retries the same block, and the failure is visible in health.
        this.stats.errors++;
        this.stats.lastError = `arc ${from}-${to}: ${error instanceof Error ? error.message : String(error)}`;
        this.arcChunk = Math.max(100, Math.floor(this.arcChunk / 4));
        break;
      }

      applied += await this.applyLogs(logs);
      chunks++;
      // Widen only where the RPC accepted the range, so a fresh database backfills in a handful of calls.
      this.arcChunk = Math.min(this.arcChunkMax, this.arcChunk * 2);
      this.deps.store.setCursors({
        ...this.deps.store.cursors(),
        arc: { chainId: ARC_CHAIN.id, blockNumber: Number(to), logIndex: 0 },
      });
      this.stats.lastArcBlock = Number(to);
      from = to + 1n;
    }
    return { applied, chunks, caughtUp: from > head };
  }

  private async applyLogs(logs: Awaited<ReturnType<PublicClient["getLogs"]>>): Promise<number> {
    let applied = 0;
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
      if (decoded.eventName !== "ExecutionReceipt") {
        await this.indexStateEvent(decoded.eventName, decoded.args, log.transactionHash as `0x${string}`);
        continue;
      }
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
      await this.indexStateEvent("ExecutionReceipt", args, log.transactionHash as `0x${string}`);
      await this.writeBack(receipt);
      applied++;
    }
    return applied;
  }

  private async loopArc(): Promise<void> {
    while (this.running) {
      try {
        await this.withRetry(() => this.pollArc().then(() => undefined), "arc");
      } catch {
        /* the loop survives; health reports lastError */
      }
      await sleep(this.deps.pollMs ?? 1_500);
    }
  }

  /**
   * The chain is the authority for state. The API never signs, so it learns that a stage opened, was
   * submitted or settled only here, from the same logs every other reader sees.
   */
  private async indexStateEvent(eventName: string, rawArgs: unknown, txHash: `0x${string}`): Promise<void> {
    const args = rawArgs as Record<string, unknown>;
    const agreementId = String(args.agreementId ?? "");
    if (!agreementId) return;

    if (eventName === "AgreementRegistered") {
      const gasUsed = await this.arcPub
        .getTransactionReceipt({ hash: txHash })
        .then((r) => Number(r.gasUsed))
        .catch(() => 0);
      const applied = this.deps.store.updateAgreement(agreementId, (agreement) => {
        agreement.client = String(args.payer);
        agreement.contractor = String(args.payee);
        agreement.verifier = String(args.verifier);
        agreement.policyHash = args.policyHash as `0x${string}`;
        agreement.policyVersion = Number(args.policyVersion);
        agreement.termEpochs = Number(args.termEpochs);
        agreement.agreementEnd = Number(args.agreementEnd);
        agreement.releaseOnApproval = (Number(args.flags) & 1) === 1;
        agreement.tx = { register: txHash, gasUsed };
      });
      if (applied) bus.emit("agreement", { agreementId, event: "AgreementRegistered", txHash });
      return;
    }

    const stageId = Number(args.stageId ?? args.milestoneId ?? -1);
    if (stageId < 0) return;

    if (eventName === "StageOpened") {
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        const stage = agreement.milestones[stageId];
        if (stage && stage.state === "LOCKED") {
          stage.state = "OPEN";
          stage.openTx = txHash;
        }
      });
      return;
    }

    if (eventName === "EvidenceSubmitted") {
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        const stage = agreement.milestones[stageId];
        if (!stage) return;
        stage.state = "SUBMITTED";
        stage.evidenceHash = args.evidenceHash as `0x${string}`;
        // Indexed verbatim from the event: records submitted before 2026-12-09 carry milliseconds
        // on chain. Readers normalise (toUnixSeconds); this index does not rewrite what it indexed.
        stage.evidenceExpiresAt = Number(args.evidenceExpiresAt);
        stage.submitTx = txHash;
      });
      return;
    }

    if (eventName === "ExecutionReceipt") {
      const action = Number(args.action);
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        const stage = agreement.milestones[stageId];
        if (!stage) return;
        stage.state = action === 1 ? "SETTLED" : "REJECTED";
        stage.attestation = {
          eventId: args.eventId as `0x${string}`,
          txHash,
          gasUsed: 0,
          actionSequence: Number(args.actionSequence),
        };
      });
    }
  }

  /**
   * Receipt → Walrus record. Idempotent: replay is a no-op. Bounded retries live in the helper, and it
   * never throws: an unwritable receipt is reported through health and the loop keeps indexing.
   */
  private async writeBack(receipt: Receipt): Promise<void> {
    const result = await writeReceiptWithRetry(this.deps, receipt);
    if (!result.ok) {
      this.stats.errors++;
      this.stats.lastError = `writeback: ${result.error} (${result.attempts} attempts)`;
    }
  }
}
