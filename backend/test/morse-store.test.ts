import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Receipt } from "@mainspring/shared";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { describe, expect, it } from "vitest";
import { writeReceiptWithRetry } from "../src/events/receipt-writeback.js";
import { type MorseEntryRequest, type MorseEntryResult, MorseStore } from "../src/morse/store.js";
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

const entry = (n: number): MorseEntryResult => ({
  entryId: n,
  revisionId: 0,
  blobId: `walrus-blob-${n}`,
  blobObjectId: `0xblob${n}`,
  digest: `0xdigest${n}`,
});

/** A fake Morse entry writer: fails the first `failures` calls, then reports an entry. */
const fakeWriter = (
  failures = 0,
  error = "relay timed out",
): { writer: { addEntry(request: MorseEntryRequest): Promise<MorseEntryResult> }; requests: MorseEntryRequest[] } => {
  let calls = 0;
  const requests: MorseEntryRequest[] = [];
  return {
    requests,
    writer: {
      addEntry: async (request) => {
        calls++;
        requests.push(request);
        if (calls <= failures) throw new Error(error);
        return entry(calls);
      },
    },
  };
};

/** A raw-Walrus writer that would succeed if the fallback were taken. */
const fakeWalrus = (): { walrus: WalrusStore; calls: () => number } => {
  let calls = 0;
  return {
    calls: () => calls,
    walrus: {
      write: async () => {
        calls++;
        return { blobId: "raw-blob", blobObjectId: "0xraw", endEpoch: 12, registeredEpoch: 7 };
      },
    } as unknown as WalrusStore,
  };
};

const morseStore = (writer: { addEntry(request: MorseEntryRequest): Promise<MorseEntryResult> }) =>
  new MorseStore(Ed25519Keypair.generate(), {
    publicationId: "0xpublication",
    publisherCapId: "0xpublishercap",
    collection: "receipts",
    entryWriter: writer,
  });

describe("MorseStore.write", () => {
  it("publishes a receipt as an entry keyed by the Arc eventId, with the receipt as its JSON content", async () => {
    const { writer, requests } = fakeWriter();
    const store = morseStore(writer);

    const written = await store.write(receipt("0xabc"), { epochs: 5 });

    expect(requests).toHaveLength(1);
    const request = requests[0] as MorseEntryRequest;
    expect(request.name).toBe("0xabc");
    expect(request.contentType).toBe("application/json");

    const body = JSON.parse(new TextDecoder().decode(request.bytes)) as {
      type: string;
      via: string;
      publicationId: string;
      collection: string;
      receipt: Receipt;
    };
    expect(body.type).toBe("execution-receipt");
    expect(body.via).toBe("morse");
    expect(body.publicationId).toBe("0xpublication");
    expect(body.collection).toBe("receipts");
    expect(body.receipt.eventId).toBe("0xabc");

    expect(written.via).toBe("morse");
    expect(written.entryId).toBe(1);
    expect(written.blobId).toBe("walrus-blob-1");
    expect(written.collection).toBe("receipts");
  });

  it("retries a flaky entry and reports the attempt that landed", async () => {
    const { writer, requests } = fakeWriter(2);
    const store = morseStore(writer);

    const written = await store.write(receipt("0xdef"), { attempts: 4, backoffMs: 1 });

    expect(requests).toHaveLength(3);
    expect(written.entryId).toBe(3);
  });

  it("fails with the last error once attempts are exhausted", async () => {
    const { writer, requests } = fakeWriter(Number.POSITIVE_INFINITY, "upload relay 429");
    const store = morseStore(writer);

    await expect(store.write(receipt("0x999"), { attempts: 3, backoffMs: 1 })).rejects.toThrow(
      /morse entry failed after 3 attempt\(s\).*429/,
    );
    expect(requests).toHaveLength(3);
  });

  it("refuses to write when no publication or publisher cap is configured", async () => {
    const store = new MorseStore(Ed25519Keypair.generate(), { entryWriter: fakeWriter().writer });
    await expect(store.write(receipt("0x111"))).rejects.toThrow(/not configured/);
  });
});

describe("MorseStore.publishEvidence", () => {
  it("stores the sealed ciphertext bytes unchanged as a binary entry keyed by agreementId:stageId", async () => {
    const { writer, requests } = fakeWriter();
    const store = morseStore(writer);
    const ciphertext = new Uint8Array([0, 1, 2, 250, 255]);

    const written = await store.publishEvidence({
      agreementId: "0xabc",
      milestoneId: 2,
      bytes: ciphertext,
      epochs: 53,
    });

    const request = requests[0] as MorseEntryRequest;
    expect(request.name).toBe("0xabc:2");
    expect(request.contentType).toBe("application/octet-stream");
    expect(request.collection).toBe("evidence");
    expect(request.epochs).toBe(53);
    // The bytes reach Morse as produced: no re-encoding, no second encryption.
    expect(Array.from(request.bytes)).toEqual(Array.from(ciphertext));
    expect(written.collection).toBe("evidence");
    expect(written.blobId).toBe("walrus-blob-1");
    expect(written.entryId).toBe(1);
  });

  it("reads the blob's storage window back from chain for the expiry guard", async () => {
    let seen = "";
    const store = new MorseStore(Ed25519Keypair.generate(), {
      publicationId: "0xpublication",
      publisherCapId: "0xpublishercap",
      entryWriter: fakeWriter().writer,
      readBlobStorage: async (id) => {
        seen = id;
        return { registeredEpoch: 610, endEpoch: 615 };
      },
    });

    await expect(store.blobStorage("0xblob1")).resolves.toEqual({ registeredEpoch: 610, endEpoch: 615 });
    expect(seen).toBe("0xblob1");
  });

  it("fails loudly when the blob reports no storage epochs", async () => {
    const store = new MorseStore(Ed25519Keypair.generate(), {
      publicationId: "0xpublication",
      publisherCapId: "0xpublishercap",
      entryWriter: fakeWriter().writer,
      readBlobStorage: async () => ({ registeredEpoch: Number.NaN, endEpoch: Number.NaN }),
    });

    await expect(store.blobStorage("0xblob1")).rejects.toThrow(/no storage epochs/);
  });
});

describe("receipt writeback through Morse", () => {
  it("writes through Morse by default and records the entry id beside the blob id", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "morse-writeback-")));
    const morse = morseStore(fakeWriter().writer);
    const { walrus, calls } = fakeWalrus();

    const result = await writeReceiptWithRetry({ store, morse, walrus }, receipt("0xabc"), { attempts: 2 });

    expect(result.ok).toBe(true);
    expect(result.via).toBe("morse");
    expect(result.entryId).toBe(1);
    // The raw writer is never touched when Morse lands, even though it was available.
    expect(calls()).toBe(0);
    const recorded = store.writeback("0xabc");
    expect(recorded?.blobId).toBe("walrus-blob-1");
    expect(recorded?.via).toBe("morse");
    expect(recorded?.morse?.entryId).toBe(1);
    expect(recorded?.morse?.collection).toBe("receipts");
  });

  it("falls back to the raw Walrus blob only when the flag is on, and says so in the record", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "morse-fallback-")));
    const morse = morseStore(fakeWriter(Number.POSITIVE_INFINITY).writer);
    const { walrus, calls } = fakeWalrus();

    const result = await writeReceiptWithRetry({ store, morse, walrus, fallbackRawWalrus: true }, receipt("0xf00"), {
      attempts: 2,
      baseDelayMs: 1,
    });

    expect(result.ok).toBe(true);
    expect(result.via).toBe("walrus");
    expect(calls()).toBe(1);
    expect(store.writeback("0xf00")?.via).toBe("walrus");
    expect(store.writeback("0xf00")?.morse).toBeUndefined();
  });

  it("reports a Morse failure instead of falling back when the flag is off", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "morse-nofallback-")));
    const morse = morseStore(fakeWriter(Number.POSITIVE_INFINITY, "node unavailable").writer);
    const { walrus, calls } = fakeWalrus();

    const result = await writeReceiptWithRetry({ store, morse, walrus }, receipt("0xbad"), {
      attempts: 2,
      baseDelayMs: 1,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("morse:");
    expect(result.error).toContain("node unavailable");
    expect(calls()).toBe(0);
    expect(store.hasWriteback("0xbad")).toBe(false);
  });

  it("does not re-publish a receipt that already has a Morse entry", async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "morse-idempotent-")));
    const { writer, requests } = fakeWriter();
    const morse = morseStore(writer);
    store.setWriteback("0xccc", {
      blobId: "walrus-blob-0",
      blobObjectId: "0xblob0",
      endEpoch: null,
      via: "morse",
      morse: {
        entryId: 0,
        revisionId: 0,
        publicationId: "0xpublication",
        collection: "receipts",
        txDigest: "0xdigest0",
        network: "testnet",
      },
    });

    const result = await writeReceiptWithRetry({ store, morse, walrus: null }, receipt("0xccc"));

    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(0);
    expect(result.entryId).toBe(0);
    expect(requests).toHaveLength(0);
  });
});
