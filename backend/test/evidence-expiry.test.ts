import { RETENTION, toUnixSeconds } from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import {
  MAX_PLAUSIBLE_SECONDS,
  assertUnixSeconds,
  evidenceExpirySeconds,
  retentionFloorSeconds,
} from "../src/evidence/retention.ts";

/**
 * `ReactiveEventRegistry.submitEvidence` takes `uint64 evidenceExpiresAt` in unix SECONDS and checks
 * `evidenceExpiresAt <= block.timestamp || evidenceExpiresAt < agreementEnd + DISPUTE_TAIL` ->
 * EvidenceExpiryTooShort. The service used to write milliseconds, which is ~1000x the block clock,
 * so every check passed and the retention floor could not be enforced. These assertions fail if the
 * written unit ever drifts back.
 */
const NOW_MS = 1_797_000_000_000; // 2026-12-06T08:00:00Z
const NOW_SECONDS = Math.floor(NOW_MS / 1000);
const AGREEMENT_END = NOW_SECONDS + 20 * 86_400;
const TERM_EPOCHS = 60;
const REGISTERED_EPOCH = 659;
const END_EPOCH = REGISTERED_EPOCH + TERM_EPOCHS;

const written = evidenceExpirySeconds({
  nowMs: NOW_MS,
  registeredEpoch: REGISTERED_EPOCH,
  endEpoch: END_EPOCH,
  epochSeconds: RETENTION.epochSeconds,
});

describe("the evidence expiry the service writes to the registry", () => {
  it("is unix seconds, not milliseconds", () => {
    expect(Number.isInteger(written)).toBe(true);
    expect(written).toBeGreaterThan(1_700_000_000);
    expect(written).toBeLessThan(2_000_000_000);
    expect(written).toBeLessThan(MAX_PLAUSIBLE_SECONDS);
    // The exact bug: the same instant in milliseconds is ~1000x too large for the contract's clock.
    expect(written * 1000).toBeGreaterThan(1e12);
  });

  it("satisfies the contract's floor, agreementEnd + DISPUTE_TAIL", () => {
    const floor = retentionFloorSeconds(AGREEMENT_END);
    expect(floor).toBe(AGREEMENT_END + 30 * 86_400);
    expect(written).toBeGreaterThanOrEqual(floor);
    // and the contract's other check: a live expiry, ahead of the block clock
    expect(written).toBeGreaterThan(NOW_SECONDS);
  });

  it("places the expiry at the end of the retained epochs", () => {
    expect(written).toBe(NOW_SECONDS + TERM_EPOCHS * RETENTION.epochSeconds);
  });

  it("reads the legacy millisecond rows back as the same instant", () => {
    expect(toUnixSeconds(written * 1000)).toBe(written);
  });

  it("refuses a millisecond value before it reaches the chain", () => {
    expect(() => assertUnixSeconds(written * 1000, "evidenceExpiresAt")).toThrow(/unix seconds/);
    expect(assertUnixSeconds(written, "evidenceExpiresAt")).toBe(written);
  });
});
