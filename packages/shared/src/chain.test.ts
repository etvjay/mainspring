import { describe, expect, it } from "vitest";
import { ARC, eip712Domain, readAddress, registryFromEnv } from "./chain.ts";
import { attestationTypedData } from "./eip712.ts";

describe("Arc chain config", () => {
  it("pins Arc testnet", () => {
    expect(ARC.id).toBe(5042002);
    expect(ARC.idHex).toBe("0x4cef52");
    expect(ARC.rpcUrl).toBe("https://rpc.testnet.arc.io");
    expect(ARC.nativeCurrency.symbol).toBe("USDC");
    expect(ARC.nativeCurrency.decimals).toBe(18);
  });

  it("builds the registry EIP-712 domain", () => {
    const domain = eip712Domain("0x0000000000000000000000000000000000000001");
    expect(domain).toEqual({
      name: "ReactiveEventProtocol",
      version: "1",
      chainId: 5042002,
      verifyingContract: "0x0000000000000000000000000000000000000001",
    });
  });

  it("refuses a malformed address", () => {
    expect(readAddress(undefined)).toBe("");
    expect(() => readAddress("0x1234")).toThrow(/20-byte address/);
    expect(registryFromEnv({ VITE_ARC_REGISTRY_ADDRESS: "0x0000000000000000000000000000000000000001" })).toBe(
      "0x0000000000000000000000000000000000000001",
    );
  });

  it("types an attestation with the contract's struct", () => {
    const typed = attestationTypedData(
      {
        eventId: `0x${"1".repeat(64)}`,
        agreementId: `0x${"2".repeat(64)}`,
        milestoneId: 0,
        action: 1,
        evidenceHash: `0x${"3".repeat(64)}`,
        policyHash: `0x${"4".repeat(64)}`,
        policyVersion: 1,
        actionSequence: 4n,
        deadline: 1_800_000_000n,
      },
      "0x0000000000000000000000000000000000000001",
    );
    expect(typed.primaryType).toBe("EventAttestation");
    expect(typed.types.EventAttestation).toHaveLength(9);
    expect(typed.message.action).toBe(1);
    expect(typed.message.milestoneId).toBe(0);
  });
});
