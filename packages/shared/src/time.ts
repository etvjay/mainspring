/**
 * The registry reads `evidenceExpiresAt` as a `uint64` unix-**seconds** timestamp. Records written
 * before 2026-12-09 hold **milliseconds** (the service multiplied the clock by 1000), and the chain
 * keeps them: a pre-fix submission is stored on chain in milliseconds because that value passed both
 * of the contract's checks — it is far below `block.timestamp`'s effect on nothing and far above
 * `agreementEnd + DISPUTE_TAIL`, which is exactly how the floor became unenforceable.
 *
 * Chain history is not rewriteable, so readers normalise instead of trusting the unit: any value at
 * or above this threshold is milliseconds and is divided by 1000 for display and comparison. The
 * bound is 1e11 seconds (year 5138), which cannot be a real seconds-based expiry, and 1e11
 * milliseconds (1973) is not a plausible millisecond one either, so the two ranges cannot collide.
 *
 * This is a read tolerance only. Every value written from now on is seconds; see
 * `backend/src/evidence/retention.ts`.
 */
export const SECONDS_MILLISECONDS_THRESHOLD = 1e11;

/** Unix seconds for a timestamp that may be seconds or the legacy milliseconds. 0 when absent. */
export function toUnixSeconds(value: string | number | bigint | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const raw = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.floor(raw >= SECONDS_MILLISECONDS_THRESHOLD ? raw / 1000 : raw);
}
