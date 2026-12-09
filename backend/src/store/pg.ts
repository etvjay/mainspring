/**
 * Postgres-backed store for operational indexing. Same contract as the JSON store; receipt
 * appends are idempotent through the primary key on event_id, so a replayed Arc receipt is a
 * no-op at the database level even if two subscribers race.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgreementRecord, Receipt } from "@mainspring/shared";
import pg from "pg";
import { type Cursors, agreementStatus } from "./index.ts";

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

  async setWriteback(
    eventId: string,
    value: { blobId: string; blobObjectId: string; endEpoch: number },
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO writeback (event_id, blob_id, blob_object_id, end_epoch) VALUES ($1,$2,$3,$4)
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, value.blobId, value.blobObjectId, value.endEpoch],
    );
  }
}
