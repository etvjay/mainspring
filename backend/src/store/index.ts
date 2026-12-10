/**
 * Store: durable state for agreements, the append-only receipt chain and cursors.
 *
 * Postgres is the operational store when DATABASE_URL is set (migrations live in
 * backend/migrations). Without it the same interface runs on a JSON file so the demo and the
 * tests need no infrastructure. Receipt appends are idempotent on the Arc eventId in both.
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgreementRecord, Receipt } from "@mainspring/shared";
import { config } from "../config.ts";

/**
 * Status is derived, never set by hand: a draft until the registration transaction is recorded,
 * COMPLETE once every stage settled, FUNDED in between. A rejection is not terminal — the stage
 * reopens — so only SETTLED counts toward completion.
 */
export function agreementStatus(
  milestones: AgreementRecord["milestones"],
  tx: AgreementRecord["tx"] = { register: "", gasUsed: 0 },
): AgreementRecord["status"] {
  if (!tx?.register) return "DRAFT";
  const settled = milestones.every((m) => m.state === "SETTLED");
  return settled ? "COMPLETE" : "FUNDED";
}

export interface Cursors {
  sui: { cursorToken: string | null; checkpoint: string; eventIndex: number } | null;
  arc: { chainId: number; blockNumber: number; logIndex: number } | null;
}

interface State {
  agreements: Record<string, AgreementRecord>;
  events: Array<Receipt & { prev: string | null; appendedAt: string }>;
  processedEventIds: string[];
  cursors: Cursors;
  writeback: Record<string, { blobId: string; blobObjectId: string; endEpoch: number }>;
}

const EMPTY = (): State => ({
  agreements: {},
  events: [],
  processedEventIds: [],
  cursors: { sui: null, arc: null },
  writeback: {},
});

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export class Store {
  private state: State = EMPTY();
  private file: string;

  constructor(dir: string = config.dataDir) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "state.json");
    if (existsSync(this.file)) {
      this.state = { ...EMPTY(), ...(JSON.parse(readFileSync(this.file, "utf8")) as Partial<State>) };
    }
  }

  private persist(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.file);
  }

  get data(): State {
    return this.state;
  }

  listAgreements(): AgreementRecord[] {
    return Object.values(this.state.agreements).map((a) => ({
      ...a,
      status: agreementStatus(a.milestones, a.tx),
    }));
  }

  getAgreement(id: string): AgreementRecord {
    const found = this.state.agreements[id];
    if (!found) throw Object.assign(new Error("agreement not found"), { status: 404 });
    return { ...found, status: agreementStatus(found.milestones, found.tx) };
  }

  /**
   * Apply a chain event to a known agreement. Returns false when the agreement was never drafted
   * through this API, so the caller can leave it to the receipts index.
   */
  updateAgreement(id: string, mutate: (agreement: AgreementRecord) => void): boolean {
    const found = this.state.agreements[id];
    if (!found) return false;
    const next: AgreementRecord = { ...found, milestones: found.milestones.map((m) => ({ ...m })) };
    mutate(next);
    next.status = agreementStatus(next.milestones, next.tx);
    this.state.agreements[id] = next;
    this.persist();
    bus.emit("agreement", { agreementId: id, status: next.status });
    return true;
  }

  putAgreement(agreement: AgreementRecord): AgreementRecord {
    agreement.status = agreementStatus(agreement.milestones, agreement.tx);
    this.state.agreements[agreement.agreementId] = agreement;
    this.persist();
    bus.emit("agreement", { agreementId: agreement.agreementId, status: agreement.status });
    return agreement;
  }

  /** Idempotent on the Arc eventId. The only writer path for the receipt chain. */
  appendReceipt(receipt: Receipt): { applied: boolean; index: number } {
    if (this.state.processedEventIds.includes(receipt.eventId)) {
      return { applied: false, index: this.state.events.findIndex((e) => e.eventId === receipt.eventId) };
    }
    this.state.processedEventIds.push(receipt.eventId);
    this.state.events.push({
      ...receipt,
      prev: this.state.events.at(-1)?.eventId ?? null,
      appendedAt: new Date().toISOString(),
    });
    this.persist();
    bus.emit("receipt", receipt);
    return { applied: true, index: this.state.events.length - 1 };
  }

  receipts(): Array<Receipt & { prev: string | null; appendedAt: string }> {
    return this.state.events;
  }

  setCursors(cursors: Cursors): void {
    this.state.cursors = cursors;
    this.persist();
  }

  cursors(): Cursors {
    return this.state.cursors;
  }

  hasWriteback(eventId: string): boolean {
    return Boolean(this.state.writeback[`receipt:${eventId}`]);
  }

  writeback(eventId: string): { blobId: string; blobObjectId: string; endEpoch: number } | null {
    return this.state.writeback[`receipt:${eventId}`] ?? null;
  }

  setWriteback(eventId: string, value: { blobId: string; blobObjectId: string; endEpoch: number }): void {
    this.state.writeback[`receipt:${eventId}`] = value;
    this.persist();
  }
}
