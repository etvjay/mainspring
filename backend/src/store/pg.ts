/**
 * Postgres-backed store for operational indexing. Same contract as the JSON store; receipt
 * appends are idempotent through the primary key on event_id, so a replayed Arc receipt is a
 * no-op at the database level even if two subscribers race.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgreementRecord, EventEnvelope, Receipt } from "@mainspring/shared";
import { computeEventId, envelopeIdFields } from "@mainspring/shared";
import pg from "pg";
import { type Cursors, type WritebackRecord, agreementStatus } from "./index.ts";

export class PgStore {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
  }

  static async migrate(connectionString: string, migrationsDir = "migrations"): Promise<string[]> {
    const pool = new pg.Pool({ connectionString });
    const applied: string[] = [];
    try {
      for (const file of readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort()) {
        await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
        applied.push(file);
      }
    } finally {
      await pool.end();
    }
    return applied;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async putAgreement(agreement: AgreementRecord): Promise<void> {
    agreement.status = agreementStatus(agreement.milestones);
    await this.pool.query(
      `INSERT INTO agreements (agreement_id, client, contractor, verifier, status, term_epochs, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (agreement_id) DO UPDATE SET status = $5, payload = $7, updated_at = now()`,
      [
        agreement.agreementId,
        agreement.client,
        agreement.contractor,
        agreement.verifier,
        agreement.status,
        agreement.termEpochs,
        JSON.stringify(agreement),
      ],
    );
  }

  /** Content-addressed: the policy hash is the key, and an existing row is never overwritten. */
  async putRubric(hash: string, rubric: unknown): Promise<void> {
    await this.pool.query(
      `INSERT INTO rubrics (policy_hash, rubric) VALUES ($1,$2)
       ON CONFLICT (policy_hash) DO NOTHING`,
      [hash.toLowerCase(), JSON.stringify(rubric)],
    );
  }

  async getRubric(hash: string): Promise<unknown | null> {
    const { rows } = await this.pool.query("SELECT rubric FROM rubrics WHERE policy_hash = $1", [hash.toLowerCase()]);
    return rows[0]?.rubric ?? null;
  }

  async getAgreement(id: string): Promise<AgreementRecord | null> {
    const { rows } = await this.pool.query("SELECT payload FROM agreements WHERE agreement_id = $1", [id]);
    const found = rows[0]?.payload as AgreementRecord | undefined;
    return found ? { ...found, status: agreementStatus(found.milestones) } : null;
  }

  /** Returns `applied=false` when the event id was already recorded. */
  async appendReceipt(receipt: Receipt): Promise<{ applied: boolean; index: number }> {
    const head = await this.pool.query("SELECT event_id FROM receipts ORDER BY appended_at DESC LIMIT 1");
    const prev = (head.rows[0]?.event_id as string | undefined) ?? null;
    const result = await this.pool.query(
      `INSERT INTO receipts (event_id, agreement_id, milestone_id, action, action_sequence, block_number, log_index, prev_event_id, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (event_id) DO NOTHING`,
      [
        receipt.eventId,
        receipt.agreementId,
        receipt.milestoneId,
        receipt.action,
        receipt.actionSequence,
        receipt.blockNumber,
        receipt.logIndex,
        prev,
        JSON.stringify(receipt),
      ],
    );
    const { rows } = await this.pool.query("SELECT count(*)::int AS n FROM receipts");
    return { applied: (result.rowCount ?? 0) > 0, index: (rows[0]?.n as number) - 1 };
  }

  async receipts(): Promise<Receipt[]> {
    const { rows } = await this.pool.query("SELECT payload FROM receipts ORDER BY appended_at ASC");
    return rows.map((r) => r.payload as Receipt);
  }

  async setCursors(cursors: Cursors): Promise<void> {
    await this.pool.query(
      `INSERT INTO cursors (name, value) VALUES ('main', $1)
       ON CONFLICT (name) DO UPDATE SET value = $1, updated_at = now()`,
      [JSON.stringify(cursors)],
    );
  }

  async cursors(): Promise<Cursors> {
    const { rows } = await this.pool.query("SELECT value FROM cursors WHERE name = 'main'");
    return (rows[0]?.value as Cursors | undefined) ?? { sui: null, arc: null };
  }

  async hasWriteback(eventId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query("SELECT 1 FROM writeback WHERE event_id = $1", [eventId]);
    return (rowCount ?? 0) > 0;
  }

  async setWriteback(eventId: string, value: WritebackRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO writeback (event_id, blob_id, blob_object_id, end_epoch, via, morse, storage, read_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        eventId,
        value.blobId,
        value.blobObjectId,
        value.endEpoch,
        value.via ?? null,
        value.morse ? JSON.stringify(value.morse) : null,
        value.storage ?? null,
        value.readUrl ?? null,
      ],
    );
  }

  /** The agreement's envelope history, ordered by `eventSequence`. */
  async envelopes(agreementId: string): Promise<EventEnvelope[]> {
    const { rows } = await this.pool.query(
      "SELECT payload FROM event_envelopes WHERE agreement_id = $1 ORDER BY event_sequence ASC",
      [agreementId.toLowerCase()],
    );
    return rows.map((row) => row.payload as EventEnvelope);
  }

  /**
   * Append one record. Idempotent on `event_id`; the id is recomputed from the record's own committed
   * fields so a tampered copy cannot land under a real id. Returns `applied=false` with a reason when
   * the row is a replay (`replayed`) or its id does not follow from its fields.
   */
  async appendEnvelope(envelope: EventEnvelope): Promise<{ applied: boolean; index: number; reason?: string }> {
    if (computeEventId(envelopeIdFields(envelope)).toLowerCase() !== envelope.eventId.toLowerCase()) {
      return { applied: false, index: -1, reason: "event-id-mismatch" };
    }
    const result = await this.pool.query(
      `INSERT INTO event_envelopes (event_id, agreement_id, event_sequence, event_type, milestone_id,
         action_sequence, previous_event_id, occurred_at, observed_at, source_kind, source_id, source_proof,
         evidence_commitment, policy_hash, policy_version, visibility, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        envelope.eventId,
        envelope.agreementId.toLowerCase(),
        envelope.eventSequence,
        envelope.eventType,
        envelope.milestoneId,
        envelope.actionSequence,
        envelope.previousEventId,
        envelope.occurredAt,
        envelope.observedAt,
        envelope.sourceKind,
        envelope.sourceId,
        envelope.sourceProof,
        envelope.evidenceCommitment,
        envelope.policyHash,
        envelope.policyVersion,
        envelope.visibility,
        JSON.stringify(envelope),
      ],
    );
    return { applied: (result.rowCount ?? 0) > 0, index: envelope.eventSequence - 1 };
  }

  /** Append a derived history's missing tail. Order is the caller's; the table enforces the position. */
  async syncEnvelopes(
    envelopes: readonly EventEnvelope[],
  ): Promise<{ applied: number; refused: Array<{ eventId: string; reason: string }> }> {
    let applied = 0;
    const refused: Array<{ eventId: string; reason: string }> = [];
    for (const envelope of envelopes) {
      const result = await this.appendEnvelope(envelope);
      if (result.applied) applied++;
      else if (result.reason) refused.push({ eventId: envelope.eventId, reason: result.reason });
    }
    return { applied, refused };
  }
}
