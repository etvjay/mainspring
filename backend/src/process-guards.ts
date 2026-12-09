/**
 * Process-level guards.
 *
 * The service is a long-lived indexer: the chain is the system of record and this process only mirrors it,
 * so losing it costs availability and nothing else. Node exits on an unhandled rejection by default, which
 * means one failed wallet call in a background task takes the API down for every reader — the failure that
 * happened when the Walrus writer ran dry. These guards record the reason, expose it through `/health`, and
 * keep serving.
 */
export interface ProcessGuardStats {
  unhandledRejections: number;
  uncaughtExceptions: number;
  lastError: string | null;
  lastAt: string | null;
}

export const processGuards: ProcessGuardStats = {
  unhandledRejections: 0,
  uncaughtExceptions: 0,
  lastError: null,
  lastAt: null,
};

const record = (kind: "unhandledRejection" | "uncaughtException", reason: unknown): void => {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (kind === "unhandledRejection") processGuards.unhandledRejections++;
  else processGuards.uncaughtExceptions++;
  processGuards.lastError = `${kind}: ${message}`;
  processGuards.lastAt = new Date().toISOString();
  console.log(JSON.stringify({ at: processGuards.lastAt, guarded: kind, reason: message }));
};

/** Exported so a test can drive the guard without provoking a real process exit. */
export function onUnhandledRejection(reason: unknown): void {
  record("unhandledRejection", reason);
}

export function onUncaughtException(error: unknown): void {
  record("uncaughtException", error);
}

let installed = false;

/** Idempotent: the API can boot a watcher and a server without stacking handlers. */
export function installProcessGuards(): ProcessGuardStats {
  if (installed) return processGuards;
  installed = true;
  process.on("unhandledRejection", onUnhandledRejection);
  process.on("uncaughtException", onUncaughtException);
  return processGuards;
}
