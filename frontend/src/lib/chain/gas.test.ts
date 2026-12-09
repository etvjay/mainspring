import { describe, expect, it } from "vitest";
import { GAS_FLOORS, GAS_PADDING_PERCENT } from "./registry";

/**
 * Measured on the hardened registry (Arc testnet, 2026-12-09):
 * registerAgreement 262,146 · openStage 31,126 · submitEvidence 84,961–102,049
 * · attest 102,106 · withdraw ~46,000.
 */
const MEASURED: Record<string, number> = {
  registerAgreement: 262_146,
  openStage: 31_126,
  submitEvidence: 102_049,
  attest: 102_106,
  withdraw: 46_000,
};

describe("gas policy", () => {
  it("pads estimates by 25%", () => {
    expect(GAS_PADDING_PERCENT).toBe(25n);
  });

  it("never sets a floor below the measured cost of a call", () => {
    for (const [name, measured] of Object.entries(MEASURED)) {
      const floor = GAS_FLOORS[name];
      expect(floor, `${name} floor missing`).toBeDefined();
      expect(Number(floor), `${name} floor below measured ${measured}`).toBeGreaterThanOrEqual(measured);
    }
  });
});
