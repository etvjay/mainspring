/**
 * The visitor's own agreements, remembered in this browser.
 *
 * The service's run ledger is the authority on what a run returned; this list only remembers which
 * runs are theirs, so the sidebar and the overview can point back at them. It never invents a state:
 * a row shows what was recorded when the run finished, and the agreement view re-reads the service.
 */
import { agreementPath, withBase } from "./url";

export interface RecentAgreement {
  agreementId: string;
  /** Where the record lives: a recorded demo run, or a real agreement the visitor's wallet registered. */
  source?: "demo" | "wallet";
  runId: string;
  title: string;
  templateId: string;
  amountUsdc: string;
  settled: boolean;
  releasedUsdc: string;
  refundedUsdc: string;
  createdAt: string;
  /** True when the run stopped waiting for the counterparty's signature. */
  awaitingAcceptance?: boolean;
}

/** The page that can show this row. A wallet registration has no demo run, so it opens the record lookup. */
export function recordPath(row: Pick<RecentAgreement, "agreementId" | "source">): string {
  return row.source === "wallet"
    ? withBase(`/app/viewer/?id=${row.agreementId}`)
    : agreementPath(row.agreementId);
}

const KEY = "mainspring.recent.v1";
const CAP = 20;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadRecent(): RecentAgreement[] {
  const raw = storage()?.getItem(KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is RecentAgreement =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as RecentAgreement).agreementId === "string" &&
        typeof (entry as RecentAgreement).runId === "string" &&
        typeof (entry as RecentAgreement).title === "string",
    );
  } catch {
    return [];
  }
}

/** Newest first, one row per agreement, bounded so a demo session cannot grow the store without limit. */
export function rememberAgreement(entry: RecentAgreement): RecentAgreement[] {
  const existing = loadRecent().filter((row) => row.agreementId.toLowerCase() !== entry.agreementId.toLowerCase());
  const next = [entry, ...existing].slice(0, CAP);
  try {
    storage()?.setItem(KEY, JSON.stringify(next));
  } catch {
    // A full or blocked storage must not fail the run that just settled on chain.
  }
  return next;
}

export function clearRecent(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // nothing to clear if storage is unavailable
  }
}
