/**
 * The recent demo runs, kept so a page can replay what a run actually returned.
 *
 * A run is written by the demo runner itself and nothing else writes here, so the record is the
 * runner's own output rather than a second description of it. It is deliberately small and
 * time-bounded: this is not agreement state (the chain is), it is the last few settlements so a
 * visitor who reloads the agreement view still sees the steps and hashes of their own run.
 */
export const RUN_LEDGER_CAPACITY = 200;
export const RUN_LEDGER_TTL_MS = 24 * 60 * 60 * 1000;

/** What the ledger needs from a run result. Anything else it carries is returned untouched. */
export interface LedgerRun {
  runId: string;
  agreementId: string;
}

export interface RecordedRun<T = unknown> {
  recordedAt: string;
  result: T;
}

export interface RunLedger<T = unknown> {
  record(result: T): boolean;
  byRunId(runId: string): T | null;
  byAgreementId(agreementId: string): T | null;
  size(): number;
}

const own = (value: unknown, key: string): string => {
  if (!value || typeof value !== "object") return "";
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field.trim() : "";
};

/**
 * A result without a run id and an agreement id cannot be looked up again, so it is not recorded.
 * `record` reports that instead of storing an entry nothing can reach.
 */
export function isLedgerRun(value: unknown): value is LedgerRun {
  return /^demo_[0-9a-f]{12}$/i.test(own(value, "runId")) && /^0x[0-9a-fA-F]{64}$/.test(own(value, "agreementId"));
}

export function createRunLedger<T>(
  options: { capacity?: number; ttlMs?: number; now?: () => number } = {},
): RunLedger<T> {
  const capacity = options.capacity ?? RUN_LEDGER_CAPACITY;
  const ttlMs = options.ttlMs ?? RUN_LEDGER_TTL_MS;
  const clock = options.now ?? (() => Date.now());
  const entries: Array<{ at: number; value: T }> = [];

  const live = (): Array<{ at: number; value: T }> => {
    const cutoff = clock() - ttlMs;
    while (entries.length > 0 && (entries[0] as { at: number }).at <= cutoff) entries.shift();
    return entries;
  };

  return {
    record(result: T): boolean {
      if (!isLedgerRun(result)) return false;
      const kept = live();
      kept.push({ at: clock(), value: result });
      while (kept.length > capacity) kept.shift();
      return true;
    },
    byRunId(runId: string): T | null {
      const wanted = runId.toLowerCase();
      const found = live().findLast((entry) => own(entry.value, "runId").toLowerCase() === wanted);
      return found?.value ?? null;
    },
    byAgreementId(agreementId: string): T | null {
      const wanted = agreementId.toLowerCase();
      const found = live().findLast((entry) => own(entry.value, "agreementId").toLowerCase() === wanted);
      return found?.value ?? null;
    },
    size(): number {
      return live().length;
    },
  };
}
