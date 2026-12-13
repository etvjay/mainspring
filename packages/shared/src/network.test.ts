import { describe, expect, it } from "vitest";
import {
  NETWORKS,
  type NetworkName,
  type NetworkSelection,
  networkProblems,
  parseNetwork,
  walletChain,
} from "./network.ts";

/** A selection built from one network's own values, which must pass. Mutations then break one leg. */
function selection(network: NetworkName): NetworkSelection {
  const def = NETWORKS[network];
  return {
    network,
    arc: {
      network,
      chainId: def.arc.chainId,
      rpc: def.arc.rpc,
      explorer: def.arc.explorer,
      usdc: def.arc.usdc,
      registry: def.registry.address,
    },
    seal: {
      network,
      packageId: def.seal.packageId,
      keyServerIds: def.seal.keyServerIds,
      rpc: def.seal.rpc,
    },
    storage: {
      network,
      suiRpc: def.storage.suiRpc,
      aggregator: def.storage.aggregator,
      relay: def.storage.relay,
    },
    morse: { network, publicationId: def.morse.publicationId },
  };
}

describe("the network table", () => {
  it("pins both Arc chains and their explorers", () => {
    expect(NETWORKS.testnet.arc.chainId).toBe(5042002);
    expect(NETWORKS.testnet.arc.explorer).toBe("https://explorer.testnet.arc.io");
    expect(NETWORKS.mainnet.arc.chainId).toBe(5042);
    expect(NETWORKS.mainnet.arc.rpc).toBe("https://rpc.mainnet.arc.io");
    expect(NETWORKS.mainnet.arc.explorer).toBe("https://explorer.arc.io");
    expect(NETWORKS.mainnet.arc.usdc).toBe("0x3600000000000000000000000000000000000000");
  });

  it("does not pretend Seal is available on mainnet", () => {
    expect(NETWORKS.testnet.seal.available).toBe(true);
    expect(NETWORKS.mainnet.seal.available).toBe(false);
    expect(NETWORKS.mainnet.seal.packageId).toBeNull();
    expect(NETWORKS.mainnet.seal.keyServerIds).toHaveLength(0);
    expect(NETWORKS.mainnet.seal.unavailableReason).toContain("not published on Sui mainnet");
  });

  it("carries the owner's mainnet registry with the read that settled it", () => {
    expect(NETWORKS.mainnet.registry.address).toBe("0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7");
    expect(NETWORKS.mainnet.registry.txHash).toBe("0xe05ce593c263aee62ceda0d6ecb302a62ad6a21a106591132cc61d223b0b6f91");
    expect(NETWORKS.mainnet.registry.bytecodeBytes).toBe(9211);
    expect(NETWORKS.mainnet.registry.verifiedSelectors).toContain("acceptAgreement");
    expect(NETWORKS.testnet.registry.address).toBe("0x2d5fc950ebf9979e45cda6207af471df22c26089");
  });

  it("records storage and Morse on mainnet with mainnet epochs", () => {
    expect(NETWORKS.mainnet.storage.aggregator).toContain("walrus-mainnet");
    expect(NETWORKS.mainnet.storage.epochSeconds).toBe(14 * 24 * 60 * 60);
    expect(NETWORKS.mainnet.morse.publicationId).toBe(
      "0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d",
    );
  });

  it("parses a name and refuses a guess", () => {
    expect(parseNetwork(undefined)).toBe("testnet");
    expect(parseNetwork("")).toBe("testnet");
    expect(parseNetwork(" MAINNET ")).toBe("mainnet");
    expect(() => parseNetwork("main")).toThrow(/must be "testnet" or "mainnet"/);
  });

  it("builds wallet parameters from the same table", () => {
    expect(walletChain("mainnet").chainId).toBe("0x13b2");
    expect(walletChain("mainnet").blockExplorerUrls).toEqual(["https://explorer.arc.io"]);
    expect(walletChain("testnet").chainId).toBe("0x4cef52");
  });
});

describe("consistency between legs", () => {
  it("accepts each network on its own values", () => {
    expect(networkProblems(selection("testnet"))).toEqual([]);
    expect(networkProblems(selection("mainnet"))).toEqual([]);
  });

  it("accepts the declared split: storage mainnet while Seal is testnet", () => {
    const mixed = selection("testnet");
    mixed.storage = {
      network: "mainnet",
      suiRpc: NETWORKS.mainnet.storage.suiRpc,
      aggregator: NETWORKS.mainnet.storage.aggregator,
      relay: NETWORKS.mainnet.storage.relay,
    };
    expect(networkProblems(mixed)).toEqual([]);
  });

  it("refuses a mainnet chain id paired with a testnet explorer", () => {
    const wrong = selection("mainnet");
    wrong.arc.explorer = "https://explorer.testnet.arc.io";
    expect(networkProblems(wrong)).toContain(
      "arc explorer https://explorer.testnet.arc.io belongs to testnet, not mainnet",
    );
  });

  it("refuses a mainnet RPC paired with a testnet chain id", () => {
    const wrong = selection("mainnet");
    wrong.arc.rpc = "https://rpc.testnet.arc.io";
    expect(networkProblems(wrong).join("\n")).toContain("belongs to testnet, not mainnet");
  });

  it("refuses a mainnet Seal package with a testnet key server", () => {
    const wrong = selection("mainnet");
    wrong.seal.packageId = "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0";
    wrong.seal.keyServerIds = NETWORKS.testnet.seal.keyServerIds;
    const problems = networkProblems(wrong).join("\n");
    expect(problems).toContain("belongs to testnet, not mainnet");
  });

  it("refuses a Seal package with no key server at all", () => {
    const wrong = selection("mainnet");
    wrong.seal.packageId = `0x${"1".repeat(64)}`;
    wrong.seal.keyServerIds = [];
    expect(networkProblems(wrong)).toContain(`seal package ${wrong.seal.packageId} has no key server to pair with`);
  });

  it("refuses a mainnet storage relay with a testnet SUI node", () => {
    const wrong = selection("mainnet");
    wrong.storage.suiRpc = "https://fullnode.testnet.sui.io:443";
    expect(networkProblems(wrong).join("\n")).toContain("storage sui rpc https://fullnode.testnet.sui.io:443");
  });

  it("refuses a Morse publication on a different network than the storage", () => {
    const wrong = selection("testnet");
    wrong.storage = {
      network: "mainnet",
      suiRpc: NETWORKS.mainnet.storage.suiRpc,
      aggregator: NETWORKS.mainnet.storage.aggregator,
      relay: NETWORKS.mainnet.storage.relay,
    };
    wrong.morse = { network: "testnet", publicationId: `0x${"2".repeat(64)}` };
    expect(networkProblems(wrong).join("\n")).toContain("morse publication is on testnet but storage is on mainnet");
  });

  it("refuses a registry that is not an address", () => {
    const wrong = selection("testnet");
    wrong.arc.registry = "0x1234";
    expect(networkProblems(wrong).join("\n")).toContain("not a 0x-prefixed 20-byte address");
  });
});
