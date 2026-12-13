import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { MorseStore, morseEndpoints } from "../src/morse/store.js";

const keypair = () => Ed25519Keypair.generate();

/**
 * The wiring bug this file exists for: a Morse publication created on mainnet was read through the Seal
 * client's testnet node, and every write failed with "Object 0x2134d52… not found" — the mainnet Walrus
 * system object asked of a testnet RPC.
 */
describe("MorseStore endpoints follow the storage network", () => {
  it("defaults to the storage network's node, relay, aggregator and timeout", () => {
    expect(config.storage.network).toBe("mainnet");
    const store = new MorseStore(keypair());

    expect(store.endpoints.network).toBe("mainnet");
    expect(store.endpoints.rpcUrl).toBe("https://fullnode.mainnet.sui.io:443");
    expect(store.endpoints.relay).toBe("https://upload-relay.mainnet.walrus.space");
    expect(store.endpoints.aggregator).toBe("https://aggregator.walrus-mainnet.walrus.space");
    expect(store.endpoints.timeoutMs).toBe(config.storage.writeTimeoutMs);
    // and not the Seal leg's node, which is the bug
    expect(store.endpoints.rpcUrl).not.toBe(config.sui.rpc);
    expect(config.sui.rpc).toContain("testnet");
  });

  it("keeps the network and the RPC host in agreement", () => {
    for (const [network, rpcUrl] of [
      ["mainnet", "https://fullnode.mainnet.sui.io:443"],
      ["testnet", "https://fullnode.testnet.sui.io:443"],
    ] as const) {
      const endpoints = morseEndpoints({ network, rpcUrl });
      expect(endpoints.network).toBe(network);
      expect(/mainnet/i.test(endpoints.rpcUrl)).toBe(network === "mainnet");
    }
  });

  it("refuses a mainnet Morse store pointed at a testnet node, before any write", () => {
    expect(() => morseEndpoints({ network: "mainnet", rpcUrl: config.sui.rpc })).toThrow(
      /network "mainnet" cannot use the RPC .*testnet/,
    );
    expect(
      () => new MorseStore(keypair(), { network: "mainnet", rpcUrl: "https://fullnode.testnet.sui.io:443" }),
    ).toThrow(/cannot use the RPC/);
  });

  it("refuses a testnet Morse store pointed at a mainnet node", () => {
    expect(() => morseEndpoints({ network: "testnet", rpcUrl: "https://fullnode.mainnet.sui.io:443" })).toThrow(
      /cannot use the mainnet RPC/,
    );
  });

  it("keeps the testnet single-network deployment intact", () => {
    const store = new MorseStore(keypair(), {
      network: "testnet",
      rpcUrl: "https://fullnode.testnet.sui.io:443",
      relay: "https://upload-relay.testnet.walrus.space",
      aggregator: "https://aggregator.walrus-testnet.walrus.space",
    });

    expect(store.endpoints).toMatchObject({
      network: "testnet",
      rpcUrl: "https://fullnode.testnet.sui.io:443",
      relay: "https://upload-relay.testnet.walrus.space",
      aggregator: "https://aggregator.walrus-testnet.walrus.space",
    });
  });
});
