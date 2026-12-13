import { describe, expect, it } from "vitest";
import { ARC } from "../src/content/settled";
import { NETWORKS } from "../src/content/networks";
import { resetNetworkCache, setNetwork } from "../src/lib/network-store";
import { ARC_WALLET_CHAIN, isArc, isUserRejection, parseAnnouncement, shortAddress } from "../src/lib/wallet";
import { participationBlocked } from "../src/lib/wallet-store";

describe("EIP-6963 discovery", () => {
  it("accepts an announcement with a uuid, a name and a provider", () => {
    const provider = { request: async () => null };
    const info = parseAnnouncement({ info: { uuid: "1234", name: "Rabby" }, provider });
    expect(info?.name).toBe("Rabby");
    expect(info?.provider).toBe(provider);
    expect(info?.icon).toBeUndefined();
  });

  it("keeps only an image data URL as an icon", () => {
    const withIcon = parseAnnouncement({
      info: { uuid: "a", name: "W", icon: "data:image/svg+xml;base64,AAA" },
      provider: { request: async () => null },
    });
    expect(withIcon?.icon).toContain("data:image/");
    const withScript = parseAnnouncement({
      info: { uuid: "a", name: "W", icon: "javascript:alert(1)" },
      provider: { request: async () => null },
    });
    expect(withScript?.icon).toBeUndefined();
  });

  it("refuses a malformed announcement", () => {
    expect(parseAnnouncement(null)).toBeNull();
    expect(parseAnnouncement({ info: { name: "NoUuid" }, provider: { request: async () => null } })).toBeNull();
    expect(parseAnnouncement({ info: { uuid: "x", name: "NoProvider" } })).toBeNull();
  });
});

describe("the Arc chain a wallet is asked for", () => {
  it("is chain 5042002 with USDC at 18 decimals", () => {
    expect(parseInt(ARC_WALLET_CHAIN.chainId, 16)).toBe(ARC.chainId);
    expect(ARC_WALLET_CHAIN.nativeCurrency.symbol).toBe("USDC");
    expect(ARC_WALLET_CHAIN.nativeCurrency.decimals).toBe(18);
    expect(ARC_WALLET_CHAIN.rpcUrls[0]).toBe(ARC.rpc);
  });

  it("recognises Arc and nothing else", () => {
    expect(isArc(5042002)).toBe(true);
    expect(isArc(1)).toBe(false);
    expect(isArc(null)).toBe(false);
  });
});

describe("wallet errors and labels", () => {
  it("reads a rejection from the EIP-1193 code", () => {
    expect(isUserRejection({ code: 4001, message: "User rejected" })).toBe(true);
    expect(isUserRejection({ code: -32000 })).toBe(false);
    expect(isUserRejection(new Error("boom"))).toBe(false);
  });

  it("shortens an address without hiding which end it is", () => {
    expect(shortAddress("0x9E478941762e6B7B3B1713EE391342bd144fF9b1")).toBe("0x9E47…F9b1");
    expect(shortAddress("0x1234")).toBe("0x1234");
  });
});

describe("the participation gate", () => {
  const base = { address: "0x9E478941762e6B7B3B1713EE391342bd144fF9b1", providerName: "Rabby", provider: null, message: null };

  it("opens only for a wallet connected on Arc testnet", () => {
    expect(participationBlocked({ ...base, status: "connected", chainId: 5042002 })).toBeNull();
  });

  it("names the wrong chain instead of pretending the wallet is missing", () => {
    const blocked = participationBlocked({ ...base, status: "connected", chainId: 1 });
    expect(blocked).toContain("chain 1");
    expect(blocked).toContain(`switch to ${NETWORKS.testnet.arc.name}`);
    expect(blocked).toContain(String(NETWORKS.testnet.arc.chainId));
  });

  it("asks for a wallet when none is connected", () => {
    expect(participationBlocked({ ...base, address: null, status: "idle", chainId: null })).toContain(
      `gated by a wallet on ${NETWORKS.testnet.arc.name}`,
    );
  });

  it("asks for the selected network, not a hardcoded one", () => {
    setNetwork("mainnet");
    try {
      const blocked = participationBlocked({ ...base, status: "connected", chainId: 5042002 });
      expect(blocked).toContain(NETWORKS.mainnet.arc.name);
      expect(blocked).toContain("5042");
      expect(participationBlocked({ ...base, status: "connected", chainId: 5042 })).toBeNull();
    } finally {
      setNetwork("testnet");
      resetNetworkCache();
    }
  });
});
