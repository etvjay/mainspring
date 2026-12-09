import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Receipt } from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import { writeReceiptWithRetry } from "../src/events/receipt-writeback.js";
import { Subscriber } from "../src/events/subscriber.js";
import {
  installProcessGuards,
  onUncaughtException,
  onUnhandledRejection,
  processGuards,
} from "../src/process-guards.js";
import { Store } from "../src/store/index.js";
import type { WalrusStore } from "../src/walrus/uploader.js";

const receipt = (eventId: string): Receipt => ({
  eventId: eventId as `0x${string}`,
  agreementId: "0x01",
  milestoneId: 0,
  action: 1,
  evidenceHash: "0x02",
  actionSequence: 2,
  timestamp: 1_796_000_000,
  blockNumber: 10,
  logIndex: 1,
  txHash: "0x03",
});

/** A writer that fails the way the real one did: the Sui client throws before any blob exists. */
const failingWriter = (
  failures: number,
  message = "Insufficient balance of WAL",
): { walrus: WalrusStore; calls: () => number } => {
  let calls = 0;
  const walrus = {
    write: async () => {
      calls++;
      if (calls <= failures) throw new Error(message);
      return { blobId: "blob-1", blobObjectId: "obj-1", endEpoch: 12, registeredEpoch: 7 };
    },
  } as unknown as WalrusStore;
  return { walrus, calls: () => calls };
};

describe("receipt writeback", () => {
  it("never rejects when the writer always throws, and records the reason", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "writeback-")));
    const { walrus, calls } = failingWriter(Number.POSITIVE_INFINITY);

    const result = await writeReceiptWithRetry({ store, walrus }, receipt("0xaa"), {
      attempts: 3,
      baseDelayMs: 1,
    });

    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(3);
    expect(result.error).toContain("Insufficient balance of WAL");
    expect(calls()).toBe(3);
    expect(store.hasWriteback("0xaa")).toBe(false);
  });

  it("recovers on a later attempt and records the blob once", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "writeback-")));
    const { walrus, calls } = failingWriter(2);

    const result = await writeReceiptWithRetry({ store, walrus }, receipt("0xbb"), { attempts: 4, baseDelayMs: 1 });

    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(3);
    expect(calls()).toBe(3);
    expect(store.writeback("0xbb")?.blobId).toBe("blob-1");
  });

  it("does not write a second blob for a receipt already on Walrus", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "writeback-")));
    const { walrus, calls } = failingWriter(0);
    store.setWriteback("0xcc", { blobId: "blob-0", blobObjectId: "obj-0", endEpoch: 12 });

    const result = await writeReceiptWithRetry({ store, walrus }, receipt("0xcc"), { attempts: 2, baseDelayMs: 1 });

    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(0);
    expect(calls()).toBe(0);
  });

  it("reports a missing writer instead of throwing", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "writeback-")));
    const result = await writeReceiptWithRetry({ store, walrus: null }, receipt("0xdd"));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("no walrus writer configured");
  });
});

describe("process guards", () => {
  it("keeps the process alive through a rejected promise and counts it", async () => {
    installProcessGuards();
    const before = processGuards.unhandledRejections;

    void Promise.reject(new Error("wallet ran dry"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(processGuards.unhandledRejections).toBe(before + 1);
    expect(processGuards.lastError).toContain("wallet ran dry");
    // Reaching this line at all is the assertion: an unguarded process would have exited.
    expect(true).toBe(true);
  });

  it("records an exception and installs the guard only once", () => {
    installProcessGuards();
    installProcessGuards();
    const before = processGuards.uncaughtExceptions;
    onUncaughtException(new Error("publisher 429"));
    expect(processGuards.uncaughtExceptions).toBe(before + 1);
    expect(processGuards.lastError).toContain("publisher 429");
    onUnhandledRejection("string reason");
    expect(processGuards.lastError).toContain("string reason");
  });
});

describe("passive writeback retry", () => {
  const subscriberWith = (store: Store, walrus: WalrusStore | null) =>
    new Subscriber({ arc: {} as never, walrus, store, pollMs: 60_000, writebackRetryMs: 60_000 });

  it("writes back a receipt a previous attempt left behind", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "retry-")));
    store.appendReceipt(receipt("0x6e0f42ed"));
    const { walrus, calls } = failingWriter(0);
    const subscriber = subscriberWith(store, walrus);

    expect(subscriber.health().pendingWritebacks).toBe(1);
    const result = await subscriber.retryPendingWritebacks();

    expect(result).toEqual({ attempted: 1, written: 1 });
    expect(calls()).toBe(1);
    expect(store.writeback("0x6e0f42ed")?.blobId).toBe("blob-1");
    expect(subscriber.health().pendingWritebacks).toBe(0);
  });

  it("leaves a receipt that already has a writeback alone", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "retry-")));
    store.appendReceipt(receipt("0x9738442c"));
    store.setWriteback("0x9738442c", { blobId: "blob-0", blobObjectId: "obj-0", endEpoch: 12 });
    const { walrus, calls } = failingWriter(0);
    const subscriber = subscriberWith(store, walrus);

    const result = await subscriber.retryPendingWritebacks();

    expect(result).toEqual({ attempted: 0, written: 0 });
    expect(calls()).toBe(0);
  });

  it("survives a writer that keeps failing and reports the queue instead", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "retry-")));
    store.appendReceipt(receipt("0xaaaa0001"));
    store.appendReceipt(receipt("0xaaaa0002"));
    const { walrus, calls } = failingWriter(Number.POSITIVE_INFINITY);
    const subscriber = subscriberWith(store, walrus);

    const result = await subscriber.retryPendingWritebacks(1);

    expect(result.attempted).toBe(1);
    expect(result.written).toBe(0);
    expect(calls()).toBe(2);
    expect(subscriber.health().pendingWritebacks).toBe(2);
    expect(subscriber.health().lastError).toContain("Insufficient balance of WAL");
  });
});
