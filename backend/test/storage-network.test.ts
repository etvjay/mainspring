import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { WriteBlobStep } from "@mysten/walrus";
import { describe, expect, it } from "vitest";
import { type SuiNetwork, config, storageNetwork } from "../src/config.js";
import { SealRegistry } from "../src/seal/principal.js";
import { WalrusStore, type WalrusWriteFlow, blobReadUrl, storageLabel } from "../src/walrus/uploader.js";

const certified = (blobId: string) => ({
  blobId,
  blobObject: {
    id: "0xblobobject",
    registeredEpoch: 45,
    certifiedEpoch: 45,
    deletable: true,
    storage: { start_epoch: 45, end_epoch: 50, storage_size: 4096 },
  },
});

/** A flow that reports the steps the real one does, writing nothing; `fail` stops it at the upload. */
const fakeFlow = (blobId: string, fail?: Error): WalrusWriteFlow => ({
  async *run(): AsyncIterable<WriteBlobStep> {
    yield { step: "registered", blobId, blobObjectId: "0xblobobject", txDigest: "digest", nonce: "bm9uY2U=" };
    if (fail) throw fail;
  },
  async getBlob() {
    return certified(blobId);
  },
});

describe("storageNetwork", () => {
  it("defaults to mainnet when STORAGE_NETWORK is unset or blank", () => {
    expect(storageNetwork(undefined)).toBe("mainnet");
    expect(storageNetwork("")).toBe("mainnet");
    expect(storageNetwork("   ")).toBe("mainnet");
  });

  it("accepts either network, case-insensitively", () => {
    expect(storageNetwork("mainnet")).toBe("mainnet");
    expect(storageNetwork("MAINNET")).toBe("mainnet");
    expect(storageNetwork("testnet")).toBe("testnet");
    expect(storageNetwork(" Testnet ")).toBe("testnet");
  });

  it("refuses a value that is neither, instead of resolving it to a guess", () => {
    expect(() => storageNetwork("main")).toThrow(/STORAGE_NETWORK must be "mainnet" or "testnet"/);
    expect(() => storageNetwork("localnet")).toThrow(/STORAGE_NETWORK/);
  });

  it("is mainnet in this deployment's defaults, on its own node and aggregator", () => {
    expect(config.storage.network).toBe("mainnet");
    expect(config.storage.rpc).toBe("https://fullnode.mainnet.sui.io:443");
    expect(config.storage.aggregator).toBe("https://aggregator.walrus-mainnet.walrus.space");
    // Mainnet has its own upload relay; it measured faster and more reliable than direct-to-node.
    expect(config.storage.relay).toBe("https://upload-relay.mainnet.walrus.space");
    expect(config.storage.writeTimeoutMs).toBe(180_000);
  });
});

describe("Seal stays on testnet while storage writes to mainnet", () => {
  const seal = new SealRegistry();
  const storage = new WalrusStore(Ed25519Keypair.generate());

  it("builds the two clients on different networks", () => {
    expect(seal.network).toBe("testnet");
    expect(storage.network).toBe("mainnet");
    expect(seal.network).not.toBe(storage.network);
  });

  it("keeps the Seal client on a testnet node and the storage client on a mainnet one", () => {
    expect(config.sui.rpc).toContain("testnet");
    expect(config.storage.rpc).toContain("mainnet");
    expect(config.storage.aggregator).toContain("mainnet");
  });

  it("labels a storage write with the network it landed on, and a read-back URL beside it", () => {
    expect(storage.storage).toBe("walrus-mainnet");
    expect(storageLabel("testnet")).toBe("walrus-testnet");
    expect(blobReadUrl("https://aggregator.walrus-mainnet.walrus.space/", "abc")).toBe(
      "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/abc",
    );
  });

  it("reports a direct write as such, carrying the label and the aggregator URL", async () => {
    const store = new WalrusStore(Ed25519Keypair.generate(), {
      network: "mainnet",
      aggregator: "https://aggregator.walrus-mainnet.walrus.space",
      relay: "",
      openFlow: () => fakeFlow("K9x5wLlBNf7FgLI2zNZL4RrLlWtXiM_09BFhJzS7-v4"),
    });

    const written = await store.write(new Uint8Array([1, 2, 3]), { attempts: 1 });

    expect(written.via).toBe("direct");
    expect(written.storage).toBe("walrus-mainnet");
    expect(written.blobId).toBe("K9x5wLlBNf7FgLI2zNZL4RrLlWtXiM_09BFhJzS7-v4");
    expect(written.readUrl).toBe(
      "https://aggregator.walrus-mainnet.walrus.space/v1/blobs/K9x5wLlBNf7FgLI2zNZL4RrLlWtXiM_09BFhJzS7-v4",
    );
    expect(written.endEpoch).toBe(50);
  });

  it("selects the relay transport when one is configured, and stays labelled by network", async () => {
    const store = new WalrusStore(Ed25519Keypair.generate(), {
      network: "testnet" as SuiNetwork,
      relay: "https://upload-relay.testnet.walrus.space",
      openFlow: () => fakeFlow("blob-testnet"),
    });

    const written = await store.write(new Uint8Array([1]), { attempts: 1 });

    expect(written.via).toBe("relay");
    expect(written.storage).toBe("walrus-testnet");
  });

  it("never falls back to the testnet-only publisher when storage is on mainnet", async () => {
    const walrusConfig = config.walrus as { publisherFallback: boolean };
    const previous = walrusConfig.publisherFallback;
    walrusConfig.publisherFallback = true;
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL) => {
      calls.push(String(input));
      throw new Error("the publisher must not be reached on mainnet");
    }) as typeof fetch;
    try {
      const store = new WalrusStore(Ed25519Keypair.generate(), {
        network: "mainnet",
        relay: "",
        openFlow: () => fakeFlow("never", new Error("no slivers from the nodes")),
      });

      await expect(store.write(new Uint8Array([1]), { attempts: 1 })).rejects.toThrow(/no slivers from the nodes/);
      expect(calls).toHaveLength(0);
    } finally {
      globalThis.fetch = realFetch;
      walrusConfig.publisherFallback = previous;
    }
  });
});
