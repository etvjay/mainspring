import type { Receipt } from "@mainspring/shared";
/**
 * Receipt → Walrus record.
 *
 * A receipt write is the one place the service touches a wallet it owns, so it is also the one place that
 * can fail for reasons no caller controls: an unfunded writer, a Walrus publisher outage, a 429. A failing
 * write must stay a reported condition — bounded retries with backoff, then a recorded error — because the
 * index, not the blob, is the system of record and a dead process indexes nothing.
 *
 * The default path is **Morse**: the receipt becomes an entry in the configured publication's collection,
 * so the audit trail is content on Walrus through Morse. `MORSE_FALLBACK_RAW_WALRUS=1` lets an exhausted
 * Morse write fall back to the raw Walrus blob this service wrote before Morse existed; the writeback
 * records which path landed, so a fallback is visible and never passed off as a Morse entry.
 */
import { config } from "../config.ts";
import type { MorseStore } from "../morse/store.ts";
import { type Store, type WritebackRecord, bus } from "../store/index.ts";
import type { WalrusStore } from "../walrus/uploader.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface ReceiptWriteback {
  ok: boolean;
  blobId: string | null;
  attempts: number;
  error: string | null;
  /** Which path produced the record. `null` when no write landed. */
  via?: "morse" | "walrus" | null;
  /** The Morse entry id, when the write went through Morse. */
  entryId?: number | null;
}

export interface ReceiptWritebackDeps {
  /** The default writer. Absent when the service has no Morse publication/cap configured. */
  morse?: MorseStore | null;
  walrus: WalrusStore | null;
  store: Store;
  /** Overrides `MORSE_FALLBACK_RAW_WALRUS`; lets a caller pin the fallback for one pass. */
  fallbackRawWalrus?: boolean;
}

export interface ReceiptWritebackOptions {
  attempts?: number;
  baseDelayMs?: number;
}

/** One bounded retry loop over a writer. Returns the record to store, or the last error. */
type AttemptOutcome =
  | { ok: true; record: WritebackRecord; attempts: number }
  | { ok: false; error: string; attempts: number };

async function withRetries(
  write: () => Promise<WritebackRecord>,
  attempts: number,
  baseDelayMs: number,
): Promise<AttemptOutcome> {
  let delay = baseDelayMs;
  let lastError = "write never attempted";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return { ok: true, record: await write(), attempts: attempt };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < attempts) {
        await sleep(delay);
        delay *= 2;
      }
    }
  }
  return { ok: false, error: lastError, attempts };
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
  if (existing) {
    return {
      ok: true,
      blobId: existing.blobId,
      attempts: 0,
      error: null,
      via: existing.via ?? null,
      entryId: existing.morse?.entryId ?? null,
    };
  }
  if (!deps.morse && !deps.walrus) {
    return { ok: false, blobId: null, attempts: 0, error: "no walrus writer configured", via: null, entryId: null };
  }

  const attempts = options.attempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const fallback = deps.fallbackRawWalrus ?? config.morse.fallbackRawWalrus;
  let spent = 0;
  let lastError = "";

  if (deps.morse) {
    const morse = deps.morse;
    // One upload per attempt: this loop, not the store, is the receipt retry policy.
    const outcome = await withRetries(
      async () => {
        const written = await morse.write(receipt, { epochs: 5, attempts: 1 });
        return {
          blobId: written.blobId,
          blobObjectId: written.blobObjectId,
          endEpoch: null,
          via: "morse",
          storage: written.storage,
          readUrl: written.readUrl,
          morse: {
            entryId: written.entryId,
            revisionId: written.revisionId,
            publicationId: written.publicationId,
            collection: written.collection,
            txDigest: written.digest,
            network: written.network,
          },
        } satisfies WritebackRecord;
      },
      attempts,
      baseDelayMs,
    );
    if (outcome.ok) return landed(deps.store, receipt, outcome.record, spent + outcome.attempts);
    spent += outcome.attempts;
    lastError = `morse: ${outcome.error}`;
    if (!(fallback && deps.walrus)) {
      bus.emit("receipt-writeback-failed", { eventId: receipt.eventId, attempts: spent, error: lastError });
      return { ok: false, blobId: null, attempts: spent, error: lastError, via: null, entryId: null };
    }
    console.warn(
      `morse write failed after ${outcome.attempts} attempt(s) (${outcome.error}); falling back to raw Walrus`,
    );
  }

  if (deps.walrus) {
    const walrus = deps.walrus;
    const outcome = await withRetries(
      async () => {
        const record = { type: "execution-receipt", receipt, appendedAt: new Date().toISOString() };
        const written = await walrus.write(new TextEncoder().encode(JSON.stringify(record)), {
          epochs: 5,
          attempts: 1,
        });
        return {
          blobId: written.blobId,
          blobObjectId: written.blobObjectId,
          endEpoch: written.endEpoch,
          via: "walrus",
          // Which network the record landed on, carried into the writeback so a reader is never left to
          // infer it from whichever aggregator happens to be configured today.
          storage: written.storage,
          readUrl: written.readUrl,
        } satisfies WritebackRecord;
      },
      attempts,
      baseDelayMs,
    );
    if (outcome.ok) return landed(deps.store, receipt, outcome.record, spent + outcome.attempts);
    spent += outcome.attempts;
    lastError = lastError ? `${lastError}; raw walrus: ${outcome.error}` : `raw walrus: ${outcome.error}`;
  }

  bus.emit("receipt-writeback-failed", { eventId: receipt.eventId, attempts: spent, error: lastError });
  return { ok: false, blobId: null, attempts: spent, error: lastError, via: null, entryId: null };
}

/** Record the landed write and report it. */
function landed(store: Store, receipt: Receipt, record: WritebackRecord, attempts: number): ReceiptWriteback {
  store.setWriteback(receipt.eventId, record);
  bus.emit("receipt-written", { eventId: receipt.eventId, blobId: record.blobId, via: record.via ?? null });
  return {
    ok: true,
    blobId: record.blobId,
    attempts,
    error: null,
    via: record.via ?? null,
    entryId: record.morse?.entryId ?? null,
  };
}
