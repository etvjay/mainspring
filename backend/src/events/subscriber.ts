/**
 * Subscriber/relayer.
 *
 * - Sui cursor: (checkpoint, eventIndex) plus the resume token.
 * - Arc cursor: (chainId, blockNumber, logIndex).
 * - Receipt writeback is idempotent on the Arc eventId: one Walrus append per receipt, ever.
 * - Every poll is wrapped in bounded exponential-backoff retry so a dropped connection resumes.
 */
import { REACTIVE_EVENT_REGISTRY_ABI, WALRUS_EVENTS } from "@mainspring/shared";
import type { Receipt } from "@mainspring/shared";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { http, createPublicClient, decodeEventLog, formatUnits } from "viem";
import type { Abi, Log, PublicClient } from "viem";
import type { ArcClient } from "../chain/arc.ts";
import { readLogWindows } from "../chain/log-window.ts";
import { config } from "../config.ts";
import type { MorseStore } from "../morse/store.ts";
import type { Store } from "../store/index.ts";
import { bus } from "../store/index.ts";
import type { WalrusStore } from "../walrus/uploader.ts";
import { syncAgreementEnvelopes } from "./envelope-sync.ts";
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
  /** Windows the endpoint asked us to slow down for; a non-zero value is normal during a replay. */
  arcThrottled: number;
  /** Envelope records appended to the durable event history (spec v0.2 §5). */
  envelopes: number;
  /** Attested facts whose on-chain eventId did not match the id derived from their own fields. */
  attestedIdMismatches: number;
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
    arcThrottled: 0,
    envelopes: 0,
    attestedIdMismatches: 0,
    lastSuiCheckpoint: null as string | null,
    lastArcBlock: null as number | null,
  };

  constructor(
    private readonly deps: {
      arc: ArcClient;
      /** The default receipt writer: Morse entries. */
      morse?: MorseStore | null;
      walrus: WalrusStore | null;
      store: Store;
      pollMs?: number;
      writebackRetryMs?: number;
      /** Overridable so a test can drive the backfill against a fake RPC. */
      arcPub?: PublicClient;
      /** Base backoff for a rate-limited window (ms) and the pause between windows. */
      arcBackoffMs?: number;
      arcPaceMs?: number;
    },
  ) {
    this.sui = new SuiGrpcClient({ network: config.sui.network, baseUrl: config.sui.rpc });
    this.arcPub =
      deps.arcPub ??
      (createPublicClient({
        chain: {
          id: config.arc.chainId,
          name: "Arc",
          nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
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
    let applied = 0;

    const read = await readLogWindows({
      getLogs: (from, to) =>
        this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: to }) as Promise<Log[]>,
      from: start,
      to: head,
      chunk: this.arcChunk,
      maxChunk: this.arcChunkMax,
      minChunk: 100,
      // Bounded per pass: a long gap resumes next poll instead of holding the loop for thousands of calls.
      maxWindows: maxChunks,
      paceMs: this.deps.arcPaceMs ?? 150,
      backoffMs: this.deps.arcBackoffMs ?? 500,
      onThrottle: () => {
        this.stats.arcThrottled++;
      },
      onWindow: async (logs, window) => {
        applied += await this.applyLogs(logs);
        this.deps.store.setCursors({
          ...this.deps.store.cursors(),
          arc: { chainId: config.arc.chainId, blockNumber: Number(window.to), logIndex: 0 },
        });
        this.stats.lastArcBlock = Number(window.to);
      },
    });
    // Widening and shrinking are learned by the helper; keep the width for the next pass.
    this.arcChunk = read.chunk;

    const failed = read.refusal ?? read.error;
    if (failed) {
      this.stats.errors++;
      this.stats.lastError = `arc ${failed.from}-${failed.to}: ${failed.error}`;
    }
    return { applied, chunks: read.windows, caughtUp: read.caughtUp };
  }

  /**
   * The chain is the authority, so an agreement the index has never seen (a fresh database, or a replay from
   * the deployment block) is created from its registration event rather than skipped. Amounts are the one
   * field the event omits — they are read from the stage structs. A record made this way has no Seal policy
   * object: this service never drafted it, so it cannot decrypt its evidence, and it says so.
   */
  private async createFromChain(
    agreementId: string,
    args: Record<string, unknown>,
    txHash: `0x${string}`,
    gasUsed: number,
  ): Promise<void> {
    const stageCount = Number(args.stageCount ?? 0) || 1;
    const id = agreementId as `0x${string}`;
    const amounts = await Promise.all(
      Array.from({ length: stageCount }, (_unused, index) => this.deps.arc.stageAmount(id, index).catch(() => 0n)),
    );
    this.deps.store.putAgreement({
      agreementId: id,
      title: "Indexed from the registry",
      client: String(args.payer),
      contractor: String(args.payee),
      verifier: String(args.verifier),
      amounts: amounts.map((amount) => formatUnits(amount, 6)),
      termEpochs: Number(args.termEpochs ?? 0),
      agreementEnd: Number(args.agreementEnd ?? 0),
      policyHash: args.policyHash as `0x${string}`,
      policyVersion: Number(args.policyVersion ?? 1),
      releaseOnApproval: (Number(args.flags ?? 0) & 1) === 1,
      rule: { all: [] },
      seal: { packageId: config.sui.packageId ?? "", policyObjectId: "", commitment: `0x${"0".repeat(64)}` },
      status: "FUNDED",
      createdAt: new Date().toISOString(),
      tx: { register: txHash, gasUsed },
      milestones: Array.from({ length: stageCount }, (_unused, index) => ({
        id: index,
        state: "LOCKED" as const,
        evidenceHash: null,
        blobId: null,
        blobObjectId: null,
        registeredEpoch: null,
        endEpoch: null,
        evidenceExpiresAt: null,
      })),
    });
  }

  private async applyLogs(logs: Awaited<ReturnType<PublicClient["getLogs"]>>): Promise<number> {
    let applied = 0;
    const touched = new Set<string>();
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
      const touchedId = String((decoded.args as Record<string, unknown> | undefined)?.agreementId ?? "");
      if (touchedId) touched.add(touchedId.toLowerCase());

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

    // Every log in this window belongs to a real agreement: fold its chain history into envelopes.
    // Failures here are reported, never fatal — the index must keep polling and a later pass re-derives
    // the same history for free, because the derivation is pure.
    for (const agreementId of touched) {
      try {
        const synced = await syncAgreementEnvelopes(this.deps.arc, this.deps.store, agreementId);
        this.stats.envelopes += synced.applied;
        if (synced.attestedIdMismatches.length > 0) {
          this.stats.attestedIdMismatches += synced.attestedIdMismatches.length;
          this.stats.lastError = `attested id mismatch on ${agreementId}: ${synced.attestedIdMismatches[0]?.chain}`;
        }
        if (synced.refused.length > 0) {
          this.stats.lastError = `envelope refused (${synced.refused[0]?.reason}) on ${agreementId}`;
        }
      } catch (error) {
        this.stats.errors++;
        this.stats.lastError = `envelope sync: ${error instanceof Error ? error.message : String(error)}`;
      }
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
      if (!applied) await this.createFromChain(agreementId, args, txHash, gasUsed);
      bus.emit("agreement", { agreementId, event: "AgreementRegistered", txHash });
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

    if (eventName === "StageRejected") {
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        const stage = agreement.milestones[stageId];
        if (!stage) return;
        // The chain reopened the stage; the refusal lives in the event, not the stage state.
        stage.state = "OPEN";
        stage.evidenceHash = null;
        stage.attestation = {
          eventId: args.eventId as `0x${string}`,
          txHash,
          gasUsed: 0,
          actionSequence: Number(args.actionSequence),
        };
      });
      return;
    }

    if (eventName === "ExecutionReceipt") {
      const action = Number(args.action);
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        const stage = agreement.milestones[stageId];
        if (!stage) return;
        stage.state = action === 1 ? "SETTLED" : "OPEN";
        stage.attestation = {
          eventId: args.eventId as `0x${string}`,
          txHash,
          gasUsed: 0,
          actionSequence: Number(args.actionSequence),
        };
      });
      return;
    }

    if (eventName === "AgreementCompleted") {
      this.deps.store.updateAgreement(agreementId, (agreement) => {
        agreement.completedAt = Number(args.timestamp);
      });
      return;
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
