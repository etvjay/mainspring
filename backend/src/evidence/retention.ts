import { RETENTION } from "@mainspring/shared";

/**
 * The registry stores `evidenceExpiresAt` as a `uint64` unix-**seconds** timestamp and validates it
 * with `evidenceExpiresAt <= block.timestamp` plus a retention floor
 * (`agreementEnd + DISPUTE_TAIL`). Anything in milliseconds is ~1000x larger than the block clock,
 * so it passes both checks and makes the floor unenforceable. Every value this service writes to
 * that field is seconds; `MAX_PLAUSIBLE_SECONDS` is the tripwire that keeps it that way.
 */
export const MAX_PLAUSIBLE_SECONDS = 1e11;

export interface RetentionInput {
  /** Millisecond clock, as `Date.now()` returns it. */
  nowMs: number;
  registeredEpoch: number;
  endEpoch: number;
  epochSeconds: number;
}

/** Unix seconds at which the blob written at `registeredEpoch` lapses. */
export function evidenceExpirySeconds(input: RetentionInput): number {
  const epochs = Math.max(0, input.endEpoch - input.registeredEpoch);
  return Math.floor(input.nowMs / 1000) + epochs * input.epochSeconds;
}

/** `agreementEnd + DISPUTE_TAIL`, the earliest expiry `submitEvidence` will accept. */
export function retentionFloorSeconds(agreementEnd: number, disputeTailSeconds = RETENTION.disputeTailSeconds): number {
  return agreementEnd + disputeTailSeconds;
}

/** Throws when a value that is about to reach the registry is not unix seconds. */
export function assertUnixSeconds(value: number, field: string): number {
  if (!Number.isInteger(value) || value <= 0 || value >= MAX_PLAUSIBLE_SECONDS) {
    throw new Error(
      `${field} must be unix seconds (got ${value}); the registry reads it as uint64 seconds and a larger unit silently defeats the retention floor`,
    );
  }
  return value;
}
