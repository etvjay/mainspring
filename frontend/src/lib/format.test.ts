import { describe, expect, it } from "vitest";
import { countdown, formatBytes, relativeTime, shortAddress, toMillis, usdc } from "./format";

describe("format", () => {
  it("renders USDC with two decimals and an optional symbol", () => {
    expect(usdc("25000")).toBe("25,000.00 USDC");
    expect(usdc(1234.5, { symbol: false })).toBe("1,234.50");
  });

  it("compacts large values when asked", () => {
    expect(usdc(1_250_000, { compact: true, symbol: false })).toBe("1.25M");
    expect(usdc(24_500, { compact: true, symbol: false })).toBe("24.5k");
  });

  it("shortens addresses at both ends", () => {
    expect(shortAddress("0x9F3c4B7d2A18eE6a05C9bB4c11D7Ae3F6c82B104")).toBe("0x9F3c…B104");
    expect(shortAddress(undefined)).toBe("—");
  });

  it("formats byte sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.00 MB");
  });

  it("counts down across days and hours", () => {
    expect(countdown(2 * 86_400_000 + 3 * 3_600_000).text).toBe("2d 03h 00m");
    expect(countdown(-1).text).toBe("expired");
  });

  it("reads unix-second timestamps without throwing", () => {
    const now = 1_796_000_000_000;
    expect(toMillis("1797662515")).toBe(1_797_662_515_000);
    expect(relativeTime("1797662515", now)).toMatch(/ago|in /);
    expect(relativeTime("not-a-date", now)).toBe("recently");
  });
});
