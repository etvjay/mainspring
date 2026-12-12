import type { Receipt } from "@mainspring/shared";
/**
 * Receipt → Walrus record.
 *
 * A receipt write is the one place the service touches a wallet it owns, so it is also the one place that
 * can fail for reasons no caller controls: an unfunded writer, a Walrus publisher outage, a 429. A failing
 * write must stay a reported condition — bounded retries with backoff, then a recorded error — because the
 * index, not the blob, is the system of record and a dead process indexes nothing.
 */
import { type Store, bus } from "../store/index.ts";
import type { WalrusStore } from "../walrus/uploader.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface ReceiptWriteback {
  ok: boolean;
  blobId: string | null;
  attempts: number;
  error: string | null;
}

export interface ReceiptWritebackDeps {
  walrus: WalrusStore | null;
  store: Store;
}

export interface ReceiptWritebackOptions {
  attempts?: number;
  baseDelayMs?: number;
}

/**
 * Never rejects. Returns `ok: false` with the reason once retries are exhausted, so the caller records the
 * failure and keeps polling instead of unwinding out of the subscriber loop.
 */
export async function writeReceiptWithRetry(
  deps: ReceiptWritebackDeps,
  receipt: Receipt,
  options: ReceiptWritebackOptions = {},
): Promise<ReceiptWriteback> {
  const existing = deps.store.writeback(receipt.eventId);
  if (existing) return { ok: true, blobId: existing.blobId, attempts: 0, error: null };
  if (!deps.walrus) return { ok: false, blobId: null, attempts: 0, error: "no walrus writer configured" };

  const attempts = options.attempts ?? 4;
  let delay = options.baseDelayMs ?? 500;
  let lastError = "";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const record = { type: "execution-receipt", receipt, appendedAt: new Date().toISOString() };
      // One upload per attempt: this loop, not the uploader, is the receipt retry policy. The uploader's
      // own resume-retry would multiply the worst case by `WALRUS_WRITE_ATTEMPTS` on a stalled relay.
      const written = await deps.walrus.write(new TextEncoder().encode(JSON.stringify(record)), {
        epochs: 5,
        attempts: 1,
      });
      deps.store.setWriteback(receipt.eventId, {
        blobId: written.blobId,
        blobObjectId: written.blobObjectId,
        endEpoch: written.endEpoch,
      });
      bus.emit("receipt-written", { eventId: receipt.eventId, blobId: written.blobId });
      return { ok: true, blobId: written.blobId, attempts: attempt, error: null };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < attempts) {
        await sleep(delay);
        delay *= 2;
      }
    }
  }

  bus.emit("receipt-writeback-failed", { eventId: receipt.eventId, attempts, error: lastError });
  return { ok: false, blobId: null, attempts, error: lastError };
}
