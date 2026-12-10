/**
 * The protocol's event history: chain logs → spec v0.2 §5 envelopes.
 *
 * There is exactly one derivation. The live subscriber and a replay from the deployment block both
 * call `deriveHistory`, so "the live-written history equals the chain-reconstructed history" is a
 * property of the code rather than a hope: same logs in, same ids out.
 *
 * ## What a log becomes
 *
 * One registry log can carry more than one protocol fact, so a log expands to an ordered list of
 * envelopes. The order inside a log is fixed here and nowhere else.
 *
 * | Registry log         | Envelopes                                                |
 * | -------------------- | -------------------------------------------------------- |
 * | AgreementRegistered  | AGREEMENT_CREATED, AGREEMENT_SIGNED, AGREEMENT_FUNDED     |
 * | StageOpened          | AGREEMENT_ADVANCED                                        |
 * | EvidenceSubmitted    | MILESTONE_SUBMITTED                                       |
 * | StageRejected        | MILESTONE_REJECTED                                        |
 * | ExecutionReceipt(1)  | MILESTONE_VERIFIED[, PAYMENT_EXECUTED]                    |
 * | ExecutionReceipt(2)  | — (StageRejected is the authority for a refusal)          |
 * | AgreementCompleted   | AGREEMENT_COMPLETED                                       |
 *
 * `eventSequence` is the chain's own order — (blockNumber, logIndex, index-within-log) — never the
 * order a poll happened to deliver. That is what makes the sequence reproducible.
 *
 * ## Agreement facts
 *
 * `policyHash`, `policyVersion` and `releaseOnApproval` come from the `AgreementRegistered` log,
 * which is always the agreement's first log, and are carried forward. Nothing here reads the store,
 * so a reconstruction needs no state but the logs.
 */
import {
  ENVELOPE_SCHEMA_VERSION,
  type EventEnvelope,
  type EventType,
  type Hex,
  computeEventId,
} from "@mainspring/shared";

/** A decoded registry log with the block timestamp resolved. */
export interface ChainLog {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: number;
  logIndex: number;
  txHash: Hex;
  /** Unix seconds of the block. Excluded from the id, but part of the record. */
  blockTimestamp: number;
  /** Chain id the log was read from; committed into `sourceProof`, never into the id. */
  chainId: number;
}

/** Facts the registration log establishes for every later event of the same agreement. */
interface AgreementFacts {
  policyHash: Hex;
  policyVersion: number;
  releaseOnApproval: boolean;
}

/** One envelope minus the fields the fold assigns (id, sequence, link, observation). */
interface Draft {
  eventType: EventType;
  milestoneId: number | null;
  actionSequence: number | null;
  evidenceCommitment: Hex | null;
  /** Set only when the chain itself named an id for this fact (an attested event). */
  attestedEventId: Hex | null;
}

const iso = (unixSeconds: number): string => new Date(unixSeconds * 1000).toISOString();
const hex32 = (value: unknown): Hex => String(value).toLowerCase() as Hex;
const num = (value: unknown): number => Number(value ?? 0);

function factsFrom(args: Record<string, unknown>): AgreementFacts {
  return {
    policyHash: hex32(args.policyHash),
    policyVersion: num(args.policyVersion),
    releaseOnApproval: (num(args.flags) & 1) === 1,
  };
}

/** The protocol facts one log carries, in the fixed order this module assigns. */
function draftsForLog(log: ChainLog, facts: AgreementFacts): Draft[] {
  const args = log.args;
  switch (log.eventName) {
    case "AgreementRegistered":
      return [
        {
          eventType: "AGREEMENT_CREATED",
          milestoneId: null,
          actionSequence: null,
          evidenceCommitment: null,
          attestedEventId: null,
        },
        {
          eventType: "AGREEMENT_SIGNED",
          milestoneId: null,
          actionSequence: null,
          evidenceCommitment: null,
          attestedEventId: null,
        },
        {
          eventType: "AGREEMENT_FUNDED",
          milestoneId: null,
          actionSequence: null,
          evidenceCommitment: null,
          attestedEventId: null,
        },
      ];
    case "StageOpened":
      return [
        {
          eventType: "AGREEMENT_ADVANCED",
          milestoneId: num(args.stageId),
          actionSequence: null,
          evidenceCommitment: null,
          attestedEventId: null,
        },
      ];
    case "EvidenceSubmitted":
      return [
        {
          eventType: "MILESTONE_SUBMITTED",
          milestoneId: num(args.stageId),
          actionSequence: num(args.actionSequence),
          evidenceCommitment: hex32(args.evidenceHash),
          attestedEventId: null,
        },
      ];
    case "StageRejected":
      return [
        {
          eventType: "MILESTONE_REJECTED",
          milestoneId: num(args.stageId),
          actionSequence: num(args.actionSequence),
          evidenceCommitment: hex32(args.evidenceHash),
          attestedEventId: hex32(args.eventId),
        },
      ];
    case "ExecutionReceipt": {
      // The refusal is already recorded from StageRejected, in the same transaction, one log earlier.
      if (num(args.action) !== 1) return [];
      // `ExecutionReceipt` names the stage `stageId`; `StageRejected` names it `stageId` too.
      const verified: Draft = {
        eventType: "MILESTONE_VERIFIED",
        milestoneId: num(args.stageId ?? args.milestoneId),
        actionSequence: num(args.actionSequence),
        evidenceCommitment: hex32(args.evidenceHash),
        attestedEventId: hex32(args.eventId),
      };
      if (!facts.releaseOnApproval) return [verified];
      return [
        verified,
        {
          eventType: "PAYMENT_EXECUTED",
          milestoneId: num(args.stageId ?? args.milestoneId),
          actionSequence: num(args.actionSequence),
          evidenceCommitment: hex32(args.evidenceHash),
          // The chain named one id for the attested decision (VERIFIED); the settlement it implies
          // is a derived fact and has no chain id of its own, so there is nothing here to compare.
          attestedEventId: null,
        },
      ];
    }
    case "AgreementCompleted":
      return [
        {
          eventType: "AGREEMENT_COMPLETED",
          milestoneId: null,
          actionSequence: null,
          evidenceCommitment: null,
          attestedEventId: null,
        },
      ];
    default:
      return [];
  }
}

/**
 * Causal rank of a log inside its own transaction.
 *
 * A transaction emits its consequences before its receipt: `attest` writes `StageOpened` (and
 * `AgreementCompleted`) before `ExecutionReceipt`, because it settles the stage first and emits the
 * receipt last. Raw log order would therefore place the advance *before* the decision that caused it,
 * and an `eventId` derived before signing — which can only know the facts up to the submission — could
 * never match the recorded order. Ordering by cause instead: the decision, then the advance it opens,
 * then completion.
 */
const CAUSAL_RANK: Record<string, number> = {
  AgreementRegistered: 0,
  EvidenceSubmitted: 0,
  StageRejected: 0,
  ExecutionReceipt: 0,
  StageOpened: 1,
  AgreementCompleted: 2,
};

/**
 * Sorts logs into the protocol's canonical order: by block, then by transaction, then causally within
 * a transaction. Deterministic for any permutation of the input, which is what a reconstruction needs.
 */
export function inChainOrder<T extends Pick<ChainLog, "blockNumber" | "logIndex" | "txHash" | "eventName">>(
  logs: readonly T[],
): T[] {
  // A transaction is a contiguous run of logs; order transactions by their first log.
  const firstIndex = new Map<string, number>();
  for (const log of logs) {
    const key = `${log.blockNumber}:${log.txHash}`;
    const seen = firstIndex.get(key);
    if (seen === undefined || log.logIndex < seen) firstIndex.set(key, log.logIndex);
  }
  const rank = (log: T): number => CAUSAL_RANK[log.eventName] ?? 0;
  return [...logs].sort(
    (a, b) =>
      a.blockNumber - b.blockNumber ||
      (firstIndex.get(`${a.blockNumber}:${a.txHash}`) ?? 0) - (firstIndex.get(`${b.blockNumber}:${b.txHash}`) ?? 0) ||
      rank(a) - rank(b) ||
      a.logIndex - b.logIndex,
  );
}

export interface DeriveOptions {
  /** ISO instant used for every `observedAt`. Reconstruction passes the replay start. */
  observedAt: string;
  /** Ids the chain named for attested events, for the conformance check below. */
  checkAttestedIds?: boolean;
}

export interface DerivedHistory {
  envelopes: EventEnvelope[];
  /**
   * Attested facts whose chain `eventId` differs from the id this module derives. Empty means every
   * attestation on this agreement was signed with a commitment-derived id.
   */
  attestedIdMismatches: Array<{ expected: Hex; chain: Hex; eventType: EventType; milestoneId: number | null }>;
}

/**
 * Fold one agreement's logs into its envelope history. Pure: no store, no clock, no RPC.
 *
 * `previousEventId` is the previous envelope's id, so each id commits to the whole history before it.
 * `sourceProof` names the exact log the fact came from: `arc:<chainId>:<txHash>:<logIndex>`.
 */
export function deriveHistory(logs: readonly ChainLog[], options: DeriveOptions): DerivedHistory {
  const ordered = inChainOrder(logs);
  const envelopes: EventEnvelope[] = [];
  const attestedIdMismatches: DerivedHistory["attestedIdMismatches"] = [];
  let facts: AgreementFacts | null = null;
  let agreementId: Hex = "0x" as Hex;
  let previousEventId: Hex | null = null;

  for (const log of ordered) {
    if (log.eventName === "AgreementRegistered") {
      facts = factsFrom(log.args);
      agreementId = hex32(log.args.agreementId);
    }
    // Facts are required to interpret a later log; a stream that starts mid-history cannot be folded.
    if (!facts) {
      throw new Error(`cannot fold ${log.eventName} for ${String(log.args.agreementId)} before AgreementRegistered`);
    }

    for (const draft of draftsForLog(log, facts)) {
      const fields = {
        schemaVersion: ENVELOPE_SCHEMA_VERSION,
        agreementId,
        milestoneId: draft.milestoneId,
        eventType: draft.eventType,
        actionSequence: draft.actionSequence,
        evidenceCommitment: draft.evidenceCommitment,
        previousEventId,
        policyHash: facts.policyHash,
        policyVersion: facts.policyVersion,
      };
      const eventId = computeEventId(fields);
      if (options.checkAttestedIds && draft.attestedEventId && draft.attestedEventId !== eventId) {
        attestedIdMismatches.push({
          expected: eventId,
          chain: draft.attestedEventId,
          eventType: draft.eventType,
          milestoneId: draft.milestoneId,
        });
      }

      const envelope: EventEnvelope = {
        schemaVersion: ENVELOPE_SCHEMA_VERSION,
        eventId,
        agreementId,
        milestoneId: draft.milestoneId,
        eventType: draft.eventType,
        eventSequence: envelopes.length + 1,
        actionSequence: draft.actionSequence,
        previousEventId,
        occurredAt: iso(log.blockTimestamp),
        observedAt: options.observedAt,
        sourceKind: "chain",
        sourceId: log.txHash,
        sourceProof: `arc:${log.chainId}:${log.txHash}:${log.logIndex}`,
        evidenceCommitment: draft.evidenceCommitment,
        evidenceRefs: [],
        policyHash: facts.policyHash,
        policyVersion: facts.policyVersion,
        // Every fact here is already public on Arc; the sealed evidence stays on Walrus.
        visibility: "public",
      };
      envelopes.push(envelope);
      previousEventId = eventId;
    }
  }

  return { envelopes, attestedIdMismatches };
}

/**
 * The id the verifier signs for an attestation, computed the same way the recorder will recompute it
 * from the receipt log. `previousEventId` must be the head of the agreement's history as the chain
 * will hold it at that moment — see `headOf`.
 */
export function deriveAttestationEventId(input: {
  agreementId: Hex;
  milestoneId: number;
  eventType: Extract<EventType, "MILESTONE_VERIFIED" | "MILESTONE_REJECTED">;
  actionSequence: number | bigint;
  evidenceCommitment: Hex | null;
  previousEventId: Hex | null;
  policyHash: Hex;
  policyVersion: number;
}): Hex {
  return computeEventId({
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    eventType: input.eventType,
    actionSequence: Number(input.actionSequence),
    evidenceCommitment: input.evidenceCommitment,
    previousEventId: input.previousEventId,
    policyHash: input.policyHash,
    policyVersion: input.policyVersion,
  });
}

/** The last envelope of a folded history, or null for an empty one. */
export function headOf(envelopes: readonly EventEnvelope[]): EventEnvelope | null {
  return envelopes.length > 0 ? (envelopes[envelopes.length - 1] as EventEnvelope) : null;
}
