/**
 * Bounded `eth_getLogs` windows.
 *
 * Arc's public RPC refuses a wide range outright ("requested range too large", `-32012`) and
 * rate-limits a burst (`-32005`). A single unbounded read from the registry deployment block
 * therefore fails as soon as the chain grows past the endpoint's cap — which it did at roughly
 * 9,300 blocks behind head. Every log reader in this service goes through here: windows widen while
 * the endpoint accepts them, shrink on a refusal, and a rate limit is retried with jittered
 * exponential backoff instead of being treated as a lost range.
 *
 * A refusal is never swallowed. It is reported to the caller (so an endpoint can fail with the
 * range it could not read) and recorded in `logWindowHealth`, which `/health` serves.
 */
import { randomInt } from "node:crypto";
import type { Log } from "viem";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface LogWindowRange {
  from: bigint;
  to: bigint;
  error: string;
}

/** What `/health` reports about log reads: the last range the endpoint refused, with its bounds. */
export interface LogWindowHealthSnapshot {
  windows: number;
  refusals: number;
  failures: number;
  lastBlock: number | null;
  lastRefusal: { from: number; to: number; error: string; at: string } | null;
  lastFailure: { from: number; to: number; error: string; at: string } | null;
}

class LogWindowHealth {
  private windows = 0;
  private refusals = 0;
  private failures = 0;
  private lastBlock: number | null = null;
  private lastRefusal: LogWindowHealthSnapshot["lastRefusal"] = null;
  private lastFailure: LogWindowHealthSnapshot["lastFailure"] = null;

  read(to: bigint): void {
    this.windows++;
    this.lastBlock = Number(to);
  }

  refused(range: { from: bigint; to: bigint; error: string }): void {
    this.refusals++;
    this.lastRefusal = {
      from: Number(range.from),
      to: Number(range.to),
      error: range.error,
      at: new Date().toISOString(),
    };
  }

  failed(range: { from: bigint; to: bigint; error: string }): void {
    this.failures++;
    this.lastFailure = {
      from: Number(range.from),
      to: Number(range.to),
      error: range.error,
      at: new Date().toISOString(),
    };
  }

  snapshot(): LogWindowHealthSnapshot {
    return {
      windows: this.windows,
      refusals: this.refusals,
      failures: this.failures,
      lastBlock: this.lastBlock,
      lastRefusal: this.lastRefusal,
      lastFailure: this.lastFailure,
    };
  }
}

/** One process-wide record: every reader (evaluate path and subscriber) writes to it. */
export const logWindowHealth = new LogWindowHealth();

export interface LogWindowRead {
  logs: Log[];
  windows: number;
  /** Last block fully fetched, or null when no window succeeded. */
  lastBlock: bigint | null;
  /** Window width to start the next read at (widened or shrunk by this pass). */
  chunk: number;
  caughtUp: boolean;
  /** The window the endpoint refused, when a refusal ended the read. */
  refusal?: LogWindowRange;
  /** The window that failed for a reason other than its width, when that ended the read. */
  error?: LogWindowRange;
}

export interface LogWindowOptions {
  /** One `getLogs` call for an inclusive range. Throwing is expected; the helper classifies it. */
  getLogs: (from: bigint, to: bigint) => Promise<Log[]>;
  from: bigint;
  to: bigint;
  /** Starting width in blocks. */
  chunk?: number;
  maxChunk?: number;
  minChunk?: number;
  /** Bounded per call: a long gap resumes on the next call instead of holding one loop for hours. */
  maxWindows?: number;
  /** Attempts for a rate-limited window, and the base delay before the first retry. */
  attempts?: number;
  backoffMs?: number;
  /** Pause between accepted windows, so a replay never looks like a burst to a shared endpoint. */
  paceMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onWindow?: (logs: Log[], window: { from: bigint; to: bigint }) => Promise<void> | void;
  onThrottle?: () => void;
  onRefusal?: (refusal: { from: bigint; to: bigint; error: string }) => void;
}

const RANGE_REFUSED = /range too large|-32012/i;
const THROTTLED = /rate limit|too many requests|429|-32005/i;

/**
 * Read every log in `[from, to]` through windows the endpoint accepts.
 *
 * The width learned here is returned as `chunk`, so a caller can persist it across passes exactly
 * as the subscriber keeps its cursor. A width the endpoint refused becomes a ceiling: widening
 * never climbs back above it, which stops a full replay from re-probing the same cap thousands of
 * times.
 */
export async function readLogWindows(options: LogWindowOptions): Promise<LogWindowRead> {
  const minChunk = Math.max(1, options.minChunk ?? 100);
  const maxChunk = Math.max(minChunk, options.maxChunk ?? 50_000);
  const pause = options.sleep ?? sleep;
  const attempts = options.attempts ?? 5;
  const backoffMs = options.backoffMs ?? 500;
  const paceMs = options.paceMs ?? 0;
  const maxWindows = options.maxWindows ?? Number.POSITIVE_INFINITY;

  let chunk = Math.min(maxChunk, Math.max(minChunk, options.chunk ?? 2_000));
  let ceiling = maxChunk;
  let from = options.from;
  let windows = 0;
  let lastBlock: bigint | null = null;
  const logs: Log[] = [];

  const fetchWindow = async (windowFrom: bigint, windowTo: bigint) => {
    let delay = backoffMs;
    for (let attempt = 1; ; attempt++) {
      try {
        return { ok: true as const, logs: await options.getLogs(windowFrom, windowTo) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (THROTTLED.test(message) && attempt < attempts) {
          options.onThrottle?.();
          // Full jitter: spread a burst across clients so one replay does not starve the endpoint.
          await pause(delay / 2 + randomInt(Math.max(1, Math.floor(delay / 2))));
          delay = Math.min(delay * 2, 8_000);
          continue;
        }
        return { ok: false as const, error: message, rangeRefused: RANGE_REFUSED.test(message) };
      }
    }
  };

  while (from <= options.to && windows < maxWindows) {
    const width = BigInt(chunk);
    const to = from + width - 1n > options.to ? options.to : from + width - 1n;
    const fetched = await fetchWindow(from, to);

    if (!fetched.ok) {
      const range = { from, to, error: fetched.error };
      if (fetched.rangeRefused) {
        logWindowHealth.refused(range);
        options.onRefusal?.(range);
        if (chunk > minChunk) {
          // A too-wide range is a tuning signal: remember the ceiling, shrink, take the same block again.
          ceiling = Math.max(minChunk, Math.floor(chunk / 2));
          chunk = Math.max(minChunk, Math.floor(chunk / 4));
          continue;
        }
        return { logs, windows, lastBlock, chunk, caughtUp: false, refusal: range };
      }
      logWindowHealth.failed(range);
      return { logs, windows, lastBlock, chunk, caughtUp: false, error: range };
    }

    logs.push(...fetched.logs);
    windows++;
    await options.onWindow?.(fetched.logs, { from, to });
    logWindowHealth.read(to);
    lastBlock = to;
    chunk = Math.min(ceiling, chunk * 2);
    from = to + 1n;
    if (from <= options.to && paceMs > 0) await pause(paceMs);
  }

  return { logs, windows, lastBlock, chunk, caughtUp: from > options.to };
}
