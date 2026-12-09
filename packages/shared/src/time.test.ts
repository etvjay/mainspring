import { describe, expect, it } from "vitest";
import { SECONDS_MILLISECONDS_THRESHOLD, toUnixSeconds } from "./time.ts";

describe("evidence expiry units", () => {
  it("leaves a unix-seconds value alone", () => {
    expect(toUnixSeconds(1_790_000_000)).toBe(1_790_000_000);
  });

  it("normalises the legacy millisecond rows the chain still holds", () => {
    expect(toUnixSeconds(1_790_000_000_000)).toBe(1_790_000_000);
  });

  it("keeps the two ranges apart", () => {
    // 1e11 seconds is year 5138; 1e11 milliseconds is 1973. Neither is a real expiry.
    expect(SECONDS_MILLISECONDS_THRESHOLD).toBe(1e11);
    expect(toUnixSeconds(SECONDS_MILLISECONDS_THRESHOLD - 1)).toBe(SECONDS_MILLISECONDS_THRESHOLD - 1);
    expect(toUnixSeconds(SECONDS_MILLISECONDS_THRESHOLD)).toBe(SECONDS_MILLISECONDS_THRESHOLD / 1000);
  });

  it("treats a missing or nonsense value as absent rather than as 1970", () => {
    expect(toUnixSeconds(null)).toBe(0);
    expect(toUnixSeconds(undefined)).toBe(0);
    expect(toUnixSeconds("")).toBe(0);
    expect(toUnixSeconds(-5)).toBe(0);
    expect(toUnixSeconds(Number.NaN)).toBe(0);
  });
});
