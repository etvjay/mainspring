import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The config module validates its legs at import time. These cases load it with a hostile environment
 * and assert it refuses, so a deployment cannot boot claiming one network while another leg answers.
 */
const ORIGINAL = { ...process.env };

const MANAGED = [
  "NETWORK",
  "ARC_NETWORK",
  "ARC_RPC",
  "ARC_EXPLORER",
  "SEAL_NETWORK",
  "SEAL_PACKAGE_ID",
  "SEAL_KEY_SERVERS",
  "STORAGE_NETWORK",
  "STORAGE_SUI_RPC",
  "STORAGE_AGGREGATOR",
  "STORAGE_RELAY",
  "MORSE_NETWORK",
  "MORSE_PUBLICATION_ID",
  "REGISTRY_ADDRESS",
] as const;

function setEnv(values: Record<string, string | undefined>): void {
  for (const name of MANAGED) delete process.env[name];
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

async function loadConfig(): Promise<typeof import("../src/config.ts")> {
  vi.resetModules();
  return import("../src/config.ts");
}

afterEach(() => {
  setEnv(ORIGINAL as Record<string, string | undefined>);
  vi.resetModules();
});

describe("network boot checks", () => {
  it("loads a coherent mainnet Arc with a testnet Seal leg, because that split is declared", async () => {
    setEnv({
      NETWORK: "mainnet",
      SEAL_NETWORK: "testnet",
      STORAGE_NETWORK: "mainnet",
      REGISTRY_ADDRESS: "0x1111111111111111111111111111111111111111",
    });
    const { config } = await loadConfig();
    expect(config.network).toBe("mainnet");
    expect(config.arc.chainId).toBe(5042);
    expect(config.arc.explorer).toBe("https://explorer.arc.io");
    expect(config.sui.network).toBe("testnet");
    expect(config.storage.network).toBe("mainnet");
  });

  it("refuses a mainnet chain id with a testnet explorer", async () => {
    setEnv({
      NETWORK: "mainnet",
      SEAL_NETWORK: "testnet",
      ARC_EXPLORER: "https://explorer.testnet.arc.io",
      REGISTRY_ADDRESS: "0x1111111111111111111111111111111111111111",
    });
    await expect(loadConfig()).rejects.toThrow(/arc explorer .* belongs to testnet, not mainnet/);
  });

  it("refuses a mainnet Seal package with testnet key servers", async () => {
    setEnv({
      NETWORK: "mainnet",
      SEAL_PACKAGE_ID: "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
      SEAL_KEY_SERVERS: "0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75",
      REGISTRY_ADDRESS: "0x1111111111111111111111111111111111111111",
    });
    await expect(loadConfig()).rejects.toThrow(/seal key server .* belongs to testnet, not mainnet/);
  });

  it("refuses mainnet when Seal has neither a package nor a key server", async () => {
    setEnv({ NETWORK: "mainnet", REGISTRY_ADDRESS: "0x1111111111111111111111111111111111111111" });
    await expect(loadConfig()).rejects.toThrow(/Seal is not available on mainnet/);
  });

  it("refuses a storage relay from the other network", async () => {
    setEnv({
      NETWORK: "testnet",
      STORAGE_NETWORK: "mainnet",
      STORAGE_RELAY: "https://upload-relay.testnet.walrus.space",
    });
    await expect(loadConfig()).rejects.toThrow(/storage relay .* belongs to testnet, not mainnet/);
  });

  it("refuses an unknown NETWORK instead of guessing", async () => {
    setEnv({ NETWORK: "production" });
    await expect(loadConfig()).rejects.toThrow(/NETWORK must be "testnet" or "mainnet"/);
  });
});
