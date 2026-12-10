/**
 * Keep the durable event history equal to the chain.
 *
 * Both paths — the live subscriber and a replay from the deployment block — call
 * `syncAgreementEnvelopes`, which derives the history from this agreement's own logs and appends
 * whatever the store is missing. There is no second derivation to drift: an envelope is written
 * exactly once, from chain, and a re-derived copy is either identical (a no-op) or a defect that
 * `syncEnvelopes` refuses and reports.
 */
import type { EventEnvelope } from "@mainspring/shared";
import type { ArcClient } from "../chain/arc.ts";
import type { Store } from "../store/index.ts";
import { deriveHistory } from "./envelope-history.ts";

export interface SyncResult {
  agreementId: string;
  envelopes: EventEnvelope[];
  /** Records appended by this call; 0 when the history was already current. */
  applied: number;
  /** Attested facts whose chain id differs from the derived one — a conformance regression. */
  attestedIdMismatches: Array<{ expected: string; chain: string; eventType: string; milestoneId: number | null }>;
  refused: Array<{ eventId: string; reason: string }>;
}

/** Derive one agreement's history from chain and append the tail the store does not have. */
export async function syncAgreementEnvelopes(arc: ArcClient, store: Store, agreementId: string): Promise<SyncResult> {
  const id = agreementId.toLowerCase() as `0x${string}`;
  const logs = await arc.agreementLogs(id);
  if (logs.length === 0) {
    return { agreementId: id, envelopes: [], applied: 0, attestedIdMismatches: [], refused: [] };
  }
  const { envelopes, attestedIdMismatches } = deriveHistory(logs, {
    observedAt: new Date().toISOString(),
    checkAttestedIds: true,
  });
  const { applied, refused } = store.syncEnvelopes(envelopes);
  return { agreementId: id, envelopes, applied, attestedIdMismatches, refused };
}
