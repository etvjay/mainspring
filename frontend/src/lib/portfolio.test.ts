import { describe, expect, it } from "vitest";
import { awaitingValue, escrowHeld, settledValue } from "./portfolio";

describe("portfolio amounts", () => {
  it("keeps a 0.1 USDC agreement at 0.1 in every aggregate", () => {
    const agreements = [
      { fundedUsdc: "0.10", paidUsdc: "0.00" },
      { fundedUsdc: "0.05", paidUsdc: "0.05" },
    ];
    expect(escrowHeld(agreements)).toBeCloseTo(0.1, 6);
    expect(settledValue(agreements)).toBeCloseTo(0.05, 6);
    expect(awaitingValue([{ state: "SUBMITTED", amountUsdc: "0.1" }])).toBeCloseTo(0.1, 6);
  });

  it("never multiplies by a wrong divisor: 9.62 stays 9.62", () => {
    const agreements = [{ fundedUsdc: "9.62", paidUsdc: "0.00" }];
    expect(escrowHeld(agreements)).toBeCloseTo(9.62, 8);
    expect(escrowHeld(agreements)).toBeLessThan(10);
  });
});
