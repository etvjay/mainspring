import { keccak256, toBytes } from "viem";
import { describe, expect, it } from "vitest";
import { agreementIdBytes, idBytes } from "./registry";

const AGREEMENT_ID = "0xea88e67cf3b25d1ba0e309f05521a2dd34631d2fd12b415e32ca1076c8944d49" as const;

describe("agreement ids", () => {
  it("leaves a bytes32 id exactly as the registry expects it", () => {
    expect(agreementIdBytes(AGREEMENT_ID)).toBe(AGREEMENT_ID);
  });

  it("hashes a free-form id instead of passing it through", () => {
    expect(agreementIdBytes("AGR-F515")).toBe(keccak256(toBytes("AGR-F515")));
  });

  it("keeps the double-hash trap visible", () => {
    // Hashing an already-bytes32 id is the bug this helper exists to prevent: reads then return nothing.
    expect(idBytes(AGREEMENT_ID)).not.toBe(AGREEMENT_ID);
  });
});
