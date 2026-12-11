/**
 * The gas shortfall path, reproduced from the live failure.
 *
 * An eval run drafted with a writer holding 0.0608 SUI and the node refused before signing:
 * `Unable to perform gas selection due to insufficient SUI balance ... required budget 80000000`. The
 * budget is now near the measured cost and a shortfall is a typed 503 with the address and the numbers,
 * so these tests pin both halves: the budget's relationship to the measurement, and the error's shape.
 */
import { describe, expect, it, vi } from "vitest";
import {
  InsufficientSuiGasError,
  LOW_SUI_WARNING_MIST,
  LOW_WAL_WARNING_UNITS,
  MEASURED_DRAFT_GAS_MIST,
  SUI_FAUCET_URL,
  assertSufficientGas,
  balanceWarnings,
  draftGasBudget,
  formatSui,
  gasShortfallFromSdkError,
} from "../src/sui/gas.js";
import { WalletStatus } from "../src/sui/wallet.js";

/** Byte-for-byte the shape of the SDK message that failed the live eval run. */
const LIVE_FAILURE =
  "Unable to perform gas selection due to insufficient SUI balance 60800000 to satisfy required budget 80000000";

describe("draft gas budget", () => {
  it("is near the measured cost, not 8x it", () => {
    const budget = draftGasBudget(undefined);
    expect(budget).toBeGreaterThanOrEqual(4n * MEASURED_DRAFT_GAS_MIST);
    // The old 80,000,000 default left gas selection failing for a writer that could afford 17 drafts.
    expect(budget).toBeLessThan(30_000_000n);
  });

  it("refuses a configured budget below what a draft has been observed to cost", () => {
    expect(draftGasBudget("3000000")).toBe(draftGasBudget(undefined));
    expect(draftGasBudget("not-a-number")).toBe(draftGasBudget(undefined));
    expect(draftGasBudget("25000000")).toBe(25_000_000n);
  });
});

describe("a writer that cannot pay for a draft", () => {
  it("refuses to sign when the balance is under the budget", () => {
    expect(() =>
      assertSufficientGas({ address: "0xwriter", balanceMist: 11_000_000n, budgetMist: 20_000_000n }),
    ).toThrow(InsufficientSuiGasError);
  });

  it("does not throw when the balance covers the budget", () => {
    expect(() =>
      assertSufficientGas({ address: "0xwriter", balanceMist: 60_800_000n, budgetMist: 20_000_000n }),
    ).not.toThrow();
    expect(() =>
      assertSufficientGas({ address: "0xwriter", balanceMist: 20_000_000n, budgetMist: 20_000_000n }),
    ).not.toThrow();
  });

  it("would have refused the budget the live failure was caused by", () => {
    // The eval writer held 0.0608 SUI: enough for the measured cost ~17 times over, not enough for the
    // 80,000,000 MIST budget it was asked for. That comparison is the whole fix.
    const live = {
      address: "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c",
      balanceMist: 60_800_000n,
    };
    expect(() => assertSufficientGas({ ...live, budgetMist: 80_000_000n })).toThrow(InsufficientSuiGasError);
    expect(() => assertSufficientGas({ ...live, budgetMist: draftGasBudget(undefined) })).not.toThrow();
  });

  it("reports status, code, address, balances and the fix", () => {
    const error = new InsufficientSuiGasError({
      address: "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c",
      balanceMist: 11_000_000n,
      budgetMist: 20_000_000n,
    });
    expect(error.status).toBe(503);
    expect(error.code).toBe("SUI_GAS_SHORTFALL");
    expect(error.body).toMatchObject({
      code: "SUI_GAS_SHORTFALL",
      address: "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c",
      balanceMist: "11000000",
      requiredMist: "20000000",
      shortfallMist: "9000000",
      shortfallSui: "0.009",
    });
    expect(error.message).toContain("0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c");
    expect(error.message).toContain("short by 0.009 SUI");
    expect(error.message).toContain(SUI_FAUCET_URL);
  });
});

describe("mapping the SDK's gas-selection failure", () => {
  const address = "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c";

  it("reproduces the live failure as a typed 503, keeping the original sentence", () => {
    const error = gasShortfallFromSdkError(new Error(LIVE_FAILURE), {
      address,
      balanceMist: 60_800_000n,
      budgetMist: 20_000_000n,
    });
    expect(error).toBeInstanceOf(InsufficientSuiGasError);
    expect(error!.status).toBe(503);
    expect(error!.body.address).toBe(address);
    // The budget the node complained about is the one reported, not the one this process sent.
    expect(error!.body.requiredMist).toBe("80000000");
    expect(error!.message).toContain("Unable to perform gas selection");
    expect(error!.message).toContain(address);
  });

  it("leaves any other Sui failure alone", () => {
    expect(
      gasShortfallFromSdkError(new Error("Transaction rejected: move abort 1"), {
        address,
        balanceMist: 1n,
        budgetMist: 2n,
      }),
    ).toBeNull();
  });
});

describe("low-balance warnings", () => {
  const address = "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c";

  it("says nothing about a funded writer", () => {
    expect(balanceWarnings({ address, sui: 1_768_133_945n, wal: 2_522_866_905n })).toEqual([]);
  });

  it("warns on SUI and WAL separately, with the numbers an operator acts on", () => {
    const warnings = balanceWarnings({ address, sui: LOW_SUI_WARNING_MIST - 1n, wal: LOW_WAL_WARNING_UNITS - 1n });
    expect(warnings.map((w) => w.code)).toEqual(["SUI_LOW", "WAL_LOW"]);
    expect(warnings[0]!.message).toContain("SUI");
    expect(warnings[1]!.message).toContain("194M");
  });

  it("reports an unreadable balance as unknown funding, not as healthy", () => {
    const warnings = balanceWarnings({ address, error: "transport closed" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe("BALANCES_UNAVAILABLE");
    expect(warnings[0]!.message).toContain(address);
  });

  it("formats MIST without losing the leading zeros of a fraction", () => {
    expect(formatSui(3_576_400n)).toBe("0.0035764");
    expect(formatSui(1_000_000_000n)).toBe("1");
    expect(formatSui(60_800_000n)).toBe("0.0608");
  });
});

describe("the writer status /health serves", () => {
  const reader = (balances: { sui: bigint; wal: bigint }) => ({
    address: "0xwriter",
    draftGasBudget: () => 20_000_000n,
    balance: async (coinType: string) => (coinType.includes("::wal::WAL") ? balances.wal : balances.sui),
  });

  it("reports SUI and WAL for the writer", async () => {
    const status = new WalletStatus(reader({ sui: 1_768_133_945n, wal: 2_522_866_905n }));
    const snapshot = await status.get();
    expect(snapshot).toMatchObject({
      address: "0xwriter",
      sui: { mist: "1768133945", sui: "1.768133945" },
      wal: { units: "2522866905", wal: "2.522866905" },
      warnings: [],
      cached: false,
    });
  });

  it("serves the cached read inside the TTL and re-reads after it", async () => {
    let now = 0;
    const balance = vi.fn(async () => 1_000_000_000n);
    const status = new WalletStatus({ ...reader({ sui: 0n, wal: 0n }), balance }, { ttlMs: 30_000, now: () => now });
    await status.get();
    expect(balance).toHaveBeenCalledTimes(2);
    now = 5_000;
    expect((await status.get()).cached).toBe(true);
    expect(balance).toHaveBeenCalledTimes(2);
    now = 31_000;
    expect((await status.get()).cached).toBe(false);
    expect(balance).toHaveBeenCalledTimes(4);
  });

  it("survives an unreadable balance and warns", async () => {
    const status = new WalletStatus({
      address: "0xwriter",
      draftGasBudget: () => 20_000_000n,
      balance: async () => {
        throw new Error("transport closed\nat some stack line");
      },
    });
    const snapshot = await status.get();
    expect(snapshot.sui).toBeNull();
    expect(snapshot.error).toBe("transport closed");
    expect(snapshot.warnings[0]!.code).toBe("BALANCES_UNAVAILABLE");
  });

  it("logs a warning once per window rather than on every health check", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let now = 0;
    const status = new WalletStatus(reader({ sui: 1n, wal: 1n }), { ttlMs: 0, now: () => now });
    await status.refresh();
    await status.refresh();
    expect(warn).toHaveBeenCalledTimes(2);
    now = 11 * 60_000;
    await status.refresh();
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });
});
