// Subscriber/relayer: Sui blob events + Arc execution receipts, persisted cursors,
// eventId idempotency, retry with backoff, and receipt writeback to Walrus.
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { createPublicClient, http, decodeEventLog } from "viem";
import { ARC, SUI } from "./config.mjs";
import { appendReceipt, data, bus, save } from "./store.mjs";

const WALRUS_EVENT_PKG = "0xd84704c17fc870b8764832c535aa6b11f21a95cd6f5bb38a9b07d2cf42220c66";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Subscriber {
  constructor({ arc, walrus, pollMs = 1_500 } = {}) {
    this.arc = arc;
    this.walrus = walrus;
    this.pollMs = pollMs;
    this.running = false;
    this.stats = { suiPolls: 0, arcPolls: 0, errors: 0, lastError: null, receipts: 0, lastSuiCheckpoint: null, lastArcBlock: null };
    this.sui = new SuiGrpcClient({ network: SUI.network, baseUrl: SUI.rpc });
    this.arcPub = createPublicClient({
      chain: { id: ARC.chainId, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: { default: { http: [ARC.rpc] } } },
      transport: http(ARC.rpc),
    });
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.loopSui();
    this.loopArc();
  }

  stop() {
    this.running = false;
  }

  health() {
    return { running: this.running, ...this.stats, cursors: data().cursors, receipts: data().events.length };
  }

  async #withRetry(fn, label) {
    let delay = 500;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await fn();
      } catch (e) {
        this.stats.errors++;
        this.stats.lastError = `${label}: ${e.shortMessage ?? e.message}`;
        if (attempt === 4) throw e;
        await sleep(delay);
        delay *= 2; // connection recovery
      }
    }
  }

  async loopSui() {
    while (this.running) {
      try {
        await this.#withRetry(async () => {
          const cursor = data().cursors.sui;
          const res = await this.sui.listEvents({
            filter: { eventType: `${WALRUS_EVENT_PKG}::events::BlobCertified` },
            limit: 20,
            order: "ascending",
            after: cursor?.cursorToken ?? null,
          });
          this.stats.suiPolls++;
          const events = res.events ?? [];
          if (events.length) {
            const last = events.at(-1);
            data().cursors.sui = { cursorToken: res.endCursor ?? null, checkpoint: String(last.checkpoint), eventIndex: Number(last.eventIndex ?? 0) };
            this.stats.lastSuiCheckpoint = String(last.checkpoint);
            save();
            bus.emit("sui", { count: events.length, checkpoint: String(last.checkpoint) });
          }
        }, "sui");
      } catch { /* keep the loop alive; health surfaces lastError */ }
      await sleep(this.pollMs);
    }
  }

  async loopArc() {
    while (this.running) {
      try {
        await this.#withRetry(async () => {
          const head = await this.arcPub.getBlockNumber();
          const from = BigInt(data().cursors.arc?.blockNumber ?? Number(head) - 5) + 1n;
          if (from > head) return;
          this.stats.arcPolls++;
          const logs = await this.arcPub.getLogs({ address: this.arc.contract, fromBlock: from, toBlock: head });
          for (const log of logs) {
            let decoded;
            try { decoded = decodeEventLog({ abi: this.arc.artifact.abi, data: log.data, topics: log.topics }); } catch { continue; }
            if (decoded.eventName !== "ExecutionReceipt") continue;
            const r = decoded.args;
            const receipt = {
              eventId: r.eventId,
              agreementId: r.agreementId,
              milestoneId: Number(r.milestoneId),
              action: Number(r.action),
              evidenceHash: r.evidenceHash,
              actionSequence: Number(r.actionSequence),
              timestamp: Number(r.timestamp),
              blockNumber: Number(log.blockNumber),
              logIndex: Number(log.logIndex),
              txHash: log.transactionHash,
            };
            const appended = appendReceipt(receipt);
            if (appended.applied) this.stats.receipts++;
            await this.#writeBack(receipt, appended);
          }
          data().cursors.arc = { chainId: ARC.chainId, blockNumber: Number(head), logIndex: 0 };
          this.stats.lastArcBlock = Number(head);
          save();
        }, "arc");
      } catch { /* keep going */ }
      await sleep(this.pollMs);
    }
  }

  /** Receipt → Walrus record → chain append. Idempotent: replay is a no-op. */
  async #writeBack(receipt, appended) {
    if (!this.walrus) return;
    const key = `receipt:${receipt.eventId}`;
    if (data().writeback?.[key]) return;
    const record = { type: "execution-receipt", receipt, prev: data().events.at(-2)?.eventId ?? null, appendedAt: new Date().toISOString() };
    try {
      const written = await this.walrus.write(new TextEncoder().encode(JSON.stringify(record)), { epochs: 5 });
      data().writeback = data().writeback ?? {};
      data().writeback[key] = { blobId: written.blobId, blobObjectId: written.blobObjectId, endEpoch: written.endEpoch };
      save();
      bus.emit("receipt-written", { eventId: receipt.eventId, blobId: written.blobId });
    } catch (e) {
      this.stats.errors++;
      this.stats.lastError = `writeback: ${e.message}`;
    }
  }
}
