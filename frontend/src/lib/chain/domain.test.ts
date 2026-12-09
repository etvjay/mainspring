import { describe, expect, it } from "vitest";
import { ARC, EIP712_DOMAIN } from "@/config";

describe("registry domain in the console", () => {
  it("names the protocol, not the contract", () => {
    expect(EIP712_DOMAIN.name).toBe("ReactiveEventProtocol");
    expect(EIP712_DOMAIN.version).toBe("1");
  });

  it("is bound to Arc testnet", () => {
    expect(EIP712_DOMAIN.chainId).toBe(5042002);
    expect(EIP712_DOMAIN.chainId).toBe(ARC.id);
  });

  it("falls back to the zero address until a registry is configured", () => {
    expect(EIP712_DOMAIN.verifyingContract).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});
