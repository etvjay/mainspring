import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { WriteBlobStep, WriteBlobStepRegistered } from "@mysten/walrus";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config.js";
import { WalrusStore, type WalrusWriteFlow } from "../src/walrus/uploader.js";

/** The shape of the abort the relay client raises: a bare `TimeoutError` from `AbortSignal.timeout`. */
const timeoutError = () =>
  Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

const registered = (blobId = "blob-registered"): WriteBlobStepRegistered => ({
  step: "registered",
  blobId,
  blobObjectId: "0xblobobject",
  txDigest: "digest-of-the-registration",
  nonce: "bm9uY2U=",
});

const certified = (blobId: string) => ({
  blobId,
  blobObject: {
    id: "0xblobobject",
    registeredEpoch: 7,
    certifiedEpoch: 7,
    deletable: true,
    storage: { start_epoch: 7, end_epoch: 12, storage_size: 4096 },
  },
});

/** A flow that reports the steps the real one does, failing the upload on demand. */
const fakeFlow = (
  steps: WriteBlobStep[],
  failOnUpload: Error | null,
  blobId: string,
): WalrusWriteFlow & { registerCalls: number } => {
  const flow = {
    registerCalls: 0,
    async *run(): AsyncIterable<WriteBlobStep> {
      for (const step of steps) {
        if (step.step === "registered") flow.registerCalls++;
        yield step;
      }
      // Registration is done; the upload under it is what times out.
      if (failOnUpload) throw failOnUpload;
    },
    async getBlob() {
      return certified(blobId);
    },
  };
  return flow;
};

const keypair = () => Ed25519Keypair.generate();

/**
 * The relay path this suite is about: `STORAGE_NETWORK` defaults to mainnet now, and mainnet writes go
 * direct to storage nodes. Pinning the network here keeps every case about the relay it names.
 */
const relayOptions = () => ({ network: "testnet" as const, relay: config.walrus.relay });

describe("WalrusStore.write", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resumes from the registered blob after a timed-out upload, instead of registering a second time", async () => {
    const first = fakeFlow([registered()], timeoutError(), "b1");
    const second = fakeFlow([], null, "b1");
    const resumes: Array<WriteBlobStepRegistered | undefined> = [];
    const flows = [first, second];

    const store = new WalrusStore(keypair(), {
      ...relayOptions(),
      openFlow: (_blob, resume) => {
        resumes.push(resume);
        return flows.shift() as WalrusWriteFlow;
      },
    });

    const written = await store.write(new Uint8Array([1, 2, 3]), { attempts: 2, backoffMs: 1 });

    expect(written.blobId).toBe("b1");
    expect(written.via).toBe("relay");
    expect(written.endEpoch).toBe(12);
    // The first attempt reaches registration and dies at the upload; the second is handed that step.
    expect(first.registerCalls).toBe(1);
    expect(resumes).toHaveLength(2);
    expect(resumes[0]).toBeUndefined();
    expect(resumes[1]).toMatchObject({ step: "registered", txDigest: "digest-of-the-registration" });
  });

  it("reports the abort once the attempt budget is spent, naming the timeout", async () => {
    let opened = 0;
    const store = new WalrusStore(keypair(), {
      ...relayOptions(),
      openFlow: () => {
        opened++;
        return fakeFlow([registered()], timeoutError(), "b1");
      },
    });

    await expect(store.write(new Uint8Array([1]), { attempts: 3, backoffMs: 1 })).rejects.toThrow(
      /after 3 attempt\(s\): TimeoutError: The operation was aborted due to timeout/,
    );
    expect(opened).toBe(3);
  });

  it("does not reach for the public publisher unless the fallback is switched on", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const store = new WalrusStore(keypair(), {
      ...relayOptions(),
      openFlow: () => fakeFlow([registered()], timeoutError(), "b1"),
    });

    await expect(store.write(new Uint8Array([1]), { attempts: 1 })).rejects.toThrow(/walrus write failed after 1/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to the publisher only when enabled, and reports the write as publisher-signed", async () => {
    const walrusConfig = config.walrus as { publisherFallback: boolean };
    const previous = walrusConfig.publisherFallback;
    walrusConfig.publisherFallback = true;
    const fetchSpy = vi.fn(async (_input: string | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          newlyCreated: {
            blobObject: {
              id: "0xpublisherblob",
              blobId: "pub-blob",
              registeredEpoch: 9,
              certifiedEpoch: 9,
              deletable: true,
              storage: { startEpoch: 9, endEpoch: 14, storageSize: 8192 },
            },
          },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchSpy);

    try {
      const store = new WalrusStore(keypair(), {
        ...relayOptions(),
        openFlow: () => fakeFlow([registered()], timeoutError(), "b1"),
      });
      const written = await store.write(new Uint8Array([1]), { attempts: 1, epochs: 5 });

      expect(written.via).toBe("publisher");
      expect(written.blobId).toBe("pub-blob");
      expect(written.endEpoch).toBe(14);
      const url = String(fetchSpy.mock.calls[0]?.[0]);
      expect(url).toContain("/v1/blobs?");
      expect(url).toContain("send_object_to=");
      expect(url).toContain("epochs=5");
    } finally {
      walrusConfig.publisherFallback = previous;
    }
  });

  it("refuses a publisher body that only says the blob already exists", async () => {
    const walrusConfig = config.walrus as { publisherFallback: boolean };
    const previous = walrusConfig.publisherFallback;
    walrusConfig.publisherFallback = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ alreadyCertified: { blobId: "old-blob", endEpoch: 3 } }))),
    );

    try {
      const store = new WalrusStore(keypair(), {
        ...relayOptions(),
        openFlow: () => fakeFlow([registered()], timeoutError(), "b1"),
      });
      await expect(store.write(new Uint8Array([1]), { attempts: 1 })).rejects.toThrow(/already holds old-blob/);
    } finally {
      walrusConfig.publisherFallback = previous;
    }
  });
});
