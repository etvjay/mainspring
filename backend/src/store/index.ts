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
import type { AgreementRecord, EventEnvelope, Receipt, Rubric } from "@mainspring/shared";
import { computeEventId, envelopeIdFields } from "@mainspring/shared";
import { config } from "../config.ts";
import { PgStore } from "./pg.ts";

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

/** Where a receipt's Morse entry lives: the publication, the collection, and the entry/revision ids. */
export interface MorseWriteback {
  entryId: number;
  revisionId: number;
  publicationId: string;
  collection: string;
  txDigest: string;
  network: string;
}

/**
 * A receipt's storage record. `blobId` is always the Walrus blob; `morse` names the entry that holds it
 * when the write went through Morse, and `via` says which path produced the record so a fallback to the
 * raw blob is visible rather than implied.
 */
export interface WritebackRecord {
  blobId: string;
  blobObjectId: string;
  /** The blob's last stored epoch. `null` when the path that wrote it does not report one (a Morse entry). */
  endEpoch: number | null;
  via?: "walrus" | "morse";
  morse?: MorseWriteback;
  /** `walrus-mainnet`, `walrus-testnet` or `morse-<network>`: the network the bytes are actually on. */
  storage?: string;
  /** The aggregator URL that serves `blobId` back, as written. */
  readUrl?: string;
}

interface State {
  agreements: Record<string, AgreementRecord>;
  events: Array<Receipt & { prev: string | null; appendedAt: string }>;
  processedEventIds: string[];
  cursors: Cursors;
  writeback: Record<string, WritebackRecord>;
  /** The protocol's event history (spec v0.2 §5), keyed by agreement, ordered by eventSequence. */
  envelopes: Record<string, EventEnvelope[]>;
  /** Compiled rubrics, keyed by their own hash — the same value the chain stores as policyHash. */
  rubrics: Record<string, Rubric>;
}

const EMPTY = (): State => ({
  agreements: {},
  events: [],
  processedEventIds: [],
  cursors: { sui: null, arc: null },
  writeback: {},
  envelopes: {},
  rubrics: {},
});

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export class Store {
  private state: State = EMPTY();
  private file: string;
  /**
   * The compiled policies a policy hash names are documents, not a cache: Postgres keeps them when
   * DATABASE_URL is set so a restart can still answer "what does this policy hash mean". The JSON
   * file stays the operational store either way.
   */
  private rubrics: PgStore | null = null;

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

  writeback(eventId: string): WritebackRecord | null {
    return this.state.writeback[`receipt:${eventId}`] ?? null;
  }

  setWriteback(eventId: string, value: WritebackRecord): void {
    this.state.writeback[`receipt:${eventId}`] = value;
    this.persist();
  }

  /**
   * Store a rubric by its hash. Content-addressed: re-storing the same rubric is a no-op, and a
   * rubric whose hash is already present cannot be silently replaced by a different one.
   */
  putRubric(hash: string, rubric: Rubric): void {
    this.state.rubrics[hash.toLowerCase()] = rubric;
    this.persist();
    const durable = this.durable();
    if (durable) {
      // A failed mirror is logged, not thrown: the agreement in hand is already written, and a
      // missing table is an ops problem, not a reason to drop the call.
      void durable.putRubric(hash, rubric).catch((error: unknown) => {
        console.error(
          `rubric ${hash} was not written to postgres: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
  }

  /** The Postgres mirror of the rubric table, or null when this service has no database. */
  private durable(): PgStore | null {
    if (this.rubrics) return this.rubrics;
    if (!config.databaseUrl) return null;
    try {
      this.rubrics = new PgStore(config.databaseUrl);
    } catch (error) {
      console.error(`postgres rubric mirror unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    return this.rubrics;
  }

  /** The rubric a policy hash names, or null when this agreement's policy was not compiled. */
  getRubric(hash: string | null | undefined): Rubric | null {
    if (!hash) return null;
    return this.state.rubrics[hash.toLowerCase()] ?? null;
  }

  /**
   * The rubric, from memory or from Postgres. This is the read that survives a restart, so it is
   * async: a caller that needs the document must await it rather than assume memory is complete.
   */
  async rubric(hash: string | null | undefined): Promise<Rubric | null> {
    if (!hash) return null;
    const cached = this.state.rubrics[hash.toLowerCase()];
    if (cached) return cached;
    const durable = this.durable();
    if (!durable) return null;
    const found = (await durable.getRubric(hash)) as Rubric | null;
    if (found) this.state.rubrics[hash.toLowerCase()] = found;
    return found;
  }

  /** The agreement's envelope history, ordered by `eventSequence` (stage 1 is index 0). */
  envelopes(agreementId: string): EventEnvelope[] {
    return this.state.envelopes[agreementId.toLowerCase()] ?? [];
  }

  /** The head of that history — what an attestation's `previousEventId` must name. */
  envelopeHead(agreementId: string): EventEnvelope | null {
    const chain = this.envelopes(agreementId);
    return chain.length > 0 ? (chain[chain.length - 1] as EventEnvelope) : null;
  }

  /**
   * Append one record. Idempotent on `eventId` (a replayed delivery is a no-op), and it refuses a
   * record that does not follow the stored head: an out-of-order `eventSequence` or a `previousEventId`
   * that names something other than the last record is an error of the writer, not a fact to store.
   * The id is recomputed from the record's own committed fields, so a tampered copy cannot land.
   */
  appendEnvelope(envelope: EventEnvelope): { applied: boolean; index: number; reason?: string } {
    const agreementId = envelope.agreementId.toLowerCase();
    const chain = this.state.envelopes[agreementId] ?? [];
    const existing = chain.findIndex((entry) => entry.eventId.toLowerCase() === envelope.eventId.toLowerCase());
    if (existing >= 0) return { applied: false, index: existing };

    if (computeEventId(envelopeIdFields(envelope)).toLowerCase() !== envelope.eventId.toLowerCase()) {
      return { applied: false, index: -1, reason: "event-id-mismatch" };
    }
    const head = chain[chain.length - 1] ?? null;
    const expectedPrevious = head ? head.eventId.toLowerCase() : null;
    const actualPrevious = envelope.previousEventId ? envelope.previousEventId.toLowerCase() : null;
    if (actualPrevious !== expectedPrevious) {
      return { applied: false, index: -1, reason: "broken-previous-event-id" };
    }
    if (envelope.eventSequence !== chain.length + 1) {
      return { applied: false, index: -1, reason: "out-of-order-event-sequence" };
    }

    this.state.envelopes[agreementId] = [...chain, envelope];
    this.persist();
    bus.emit("envelope", envelope);
    return { applied: true, index: chain.length };
  }

  /**
   * Append every record of a derived history that is not already stored, in order. This is how the
   * live subscriber and a replay converge on the same chain even if a previous pass stopped midway:
   * the derivation is pure, so re-deriving and appending the tail is safe and cheap.
   */
  syncEnvelopes(envelopes: readonly EventEnvelope[]): {
    applied: number;
    refused: Array<{ eventId: string; reason: string }>;
  } {
    let applied = 0;
    const refused: Array<{ eventId: string; reason: string }> = [];
    for (const envelope of envelopes) {
      const result = this.appendEnvelope(envelope);
      if (result.applied) applied++;
      else if (result.reason) refused.push({ eventId: envelope.eventId, reason: result.reason });
    }
    return { applied, refused };
  }
}
