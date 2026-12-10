/**
 * The protocol's event envelope — spec v0.2 §5.
 *
 * One shape for every event the protocol records, whoever produced it: a chain log, this
 * service, a Walrus attestation, an external source. Milestone agreements are application #1;
 * an SLA, an invoice or an oracle reading is a new `eventType`, not a new schema.
 *
 * ## Canonical serialisation
 *
 * Two parties must derive the same bytes from the same record, so the canonical form is fixed:
 *
 *   - objects: keys sorted by UTF-16 code unit order (JavaScript's default `Array#sort`);
 *   - no whitespace anywhere: `{"a":1,"b":[1,2]}`;
 *   - strings: JSON escaping (`JSON.stringify`), so the output is valid JSON;
 *   - numbers: JSON number form, integers only — a fractional `eventSequence` is a bug, not a style;
 *   - `null` is written as `null` and is distinct from absent; the envelope never omits a field;
 *   - arrays keep their order (`evidenceRefs` is ordered by the writer).
 *
 * `canonicalJson` refuses `undefined`, functions and non-finite numbers rather than silently
 * dropping a key: a field that vanished is exactly the drift this format exists to prevent.
 *
 * ## Event ids
 *
 * Rule 7: "Event identifiers are computed deterministically from the canonical event fields,
 * excluding the signature itself." `computeEventId` hashes the canonical form of the *committed*
 * fields — the ones a third party can recover from the record or from the chain:
 *
 *   schemaVersion, agreementId, milestoneId, eventType, actionSequence,
 *   evidenceCommitment, previousEventId, policyHash, policyVersion
 *
 * Every other field is deliberately outside the preimage:
 *
 *   - `observedAt` is the observer's clock. Two honest observers of one chain event must derive
 *     the same id, so the local clock cannot be in it.
 *   - `eventSequence` is the recorder's ordering. `previousEventId` already commits to order.
 *   - `sourceProof` carries the attestation signature (and log coordinates). Including it would
 *     make the id uncomputable before signing, and rule 7 excludes the signature outright.
 *   - `sourceId` names the carrier (a tx hash, a blob id); it is evidence *of* the event, not the
 *     event's identity, and a re-org would otherwise mint a second id for one fact.
 *   - `evidenceRefs`, `occurredAt` and `visibility` are descriptive or presentation fields.
 *
 * A third party recomputes an id from the record with `computeEventId(envelopeIdFields(record))`
 * and compares it to `record.eventId`. That is the whole check.
 */
import { keccak256, toBytes } from "viem";
import type { Hex } from "./types.ts";

export const ENVELOPE_SCHEMA_VERSION = 1 as const;

/** The nine event types of spec v0.2 §5. */
export const EVENT_TYPES = [
  "AGREEMENT_CREATED",
  "AGREEMENT_SIGNED",
  "AGREEMENT_FUNDED",
  "MILESTONE_SUBMITTED",
  "MILESTONE_VERIFIED",
  "MILESTONE_REJECTED",
  "PAYMENT_EXECUTED",
  "AGREEMENT_ADVANCED",
  "AGREEMENT_COMPLETED",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Where a record came from. `chain` is Arc; `sui`/`walrus` are Sui-side facts. */
export const SOURCE_KINDS = ["chain", "sui", "walrus", "service", "external"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** Who may read the record. `public` is everything already on a public chain. */
export const VISIBILITIES = ["public", "parties", "verifier"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/**
 * The frozen 18-field envelope (spec v0.2 §5). `milestoneId` is the stage identifier; the name is
 * historical (see ADR 0005).
 */
export interface EventEnvelope {
  schemaVersion: typeof ENVELOPE_SCHEMA_VERSION;
  /** keccak256 of the canonical committed fields; see `computeEventId`. */
  eventId: Hex;
  agreementId: Hex;
  /** Stage identifier, or null for agreement-level events. */
  milestoneId: number | null;
  eventType: EventType;
  /** 1-based position in this agreement's history. Contiguous, monotonic, assigned once. */
  eventSequence: number;
  /** The chain's `actionSequence` at this event, or null when the event is not an attestation. */
  actionSequence: number | null;
  /** The previous record's `eventId` for this agreement; null only for `eventSequence` 1. */
  previousEventId: Hex | null;
  /** ISO-8601 UTC instant the event happened at its source (the block time, for a chain event). */
  occurredAt: string;
  /** ISO-8601 UTC instant this observer recorded it. Never part of the id. */
  observedAt: string;
  sourceKind: SourceKind;
  /** Carrier of the fact: transaction hash, blob id, or an external source's id. */
  sourceId: string;
  /** Proof a third party can check: log coordinates for a chain event, the signature otherwise. */
  sourceProof: string | null;
  /** `keccak256(manifest)` as the chain holds it, when the event concerns evidence. */
  evidenceCommitment: Hex | null;
  /** Where the evidence lives (Walrus blob ids, external URLs). Empty when the fact carries none. */
  evidenceRefs: string[];
  policyHash: Hex | null;
  policyVersion: number | null;
  visibility: Visibility;
}

/** The fields whose canonical form is hashed into `eventId`. Order here is documentation only. */
export interface EventIdFields {
  schemaVersion: number;
  agreementId: Hex;
  milestoneId: number | null;
  eventType: EventType;
  actionSequence: number | null;
  evidenceCommitment: Hex | null;
  previousEventId: Hex | null;
  policyHash: Hex | null;
  policyVersion: number | null;
}

export const EVENT_ID_FIELDS = [
  "schemaVersion",
  "agreementId",
  "milestoneId",
  "eventType",
  "actionSequence",
  "evidenceCommitment",
  "previousEventId",
  "policyHash",
  "policyVersion",
] as const satisfies ReadonlyArray<keyof EventIdFields>;

/** Domain separation: an id can never collide with a hash of the same fields under another scheme. */
export const EVENT_ID_DOMAIN = "ReactiveEventProtocol/event-envelope/v1";

/**
 * Canonical JSON: sorted keys, no whitespace, integers only, `null` preserved. Throws on
 * `undefined`, non-finite numbers and non-integer numbers instead of dropping or rounding them.
 */
export function canonicalJson(value: unknown): string {
  return write(value);
}

function write(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number": {
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: non-finite number ${value}`);
      if (!Number.isInteger(value)) throw new TypeError(`canonicalJson: non-integer number ${value}`);
      return String(value);
    }
    case "bigint":
      return value.toString();
    case "object": {
      if (Array.isArray(value)) return `[${value.map(write).join(",")}]`;
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const parts: string[] = [];
      for (const key of keys) {
        const entry = record[key];
        if (entry === undefined) throw new TypeError(`canonicalJson: field "${key}" is undefined`);
        parts.push(`${JSON.stringify(key)}:${write(entry)}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`canonicalJson: unsupported value of type ${typeof value}`);
  }
}

/** Lower-cases a hex value so `0xAB` and `0xab` commit to the same id. */
function normaliseHex(value: Hex | null): Hex | null {
  return value === null ? null : (value.toLowerCase() as Hex);
}

/** Copies the committed fields into their canonical, normalised form. */
export function normaliseEventIdFields(fields: EventIdFields): EventIdFields {
  return {
    schemaVersion: fields.schemaVersion,
    agreementId: normaliseHex(fields.agreementId) as Hex,
    milestoneId: fields.milestoneId,
    eventType: fields.eventType,
    actionSequence: fields.actionSequence,
    evidenceCommitment: normaliseHex(fields.evidenceCommitment),
    previousEventId: normaliseHex(fields.previousEventId),
    policyHash: normaliseHex(fields.policyHash),
    policyVersion: fields.policyVersion,
  };
}

/**
 * The exact UTF-8 string that gets hashed. Exported so a third party can print the preimage and
 * diff it against their own canonicaliser instead of trusting ours.
 */
export function eventIdPreimage(fields: EventIdFields): string {
  const normalised = normaliseEventIdFields(fields);
  const committed: Record<string, unknown> = { domain: EVENT_ID_DOMAIN };
  for (const key of EVENT_ID_FIELDS) committed[key] = normalised[key];
  return canonicalJson(committed);
}

/** keccak256 of the canonical committed fields. Deterministic across implementations. */
export function computeEventId(fields: EventIdFields): Hex {
  return keccak256(toBytes(eventIdPreimage(fields)));
}

/** The committed fields of a complete record — what `computeEventId` hashes. */
export function envelopeIdFields(envelope: EventEnvelope): EventIdFields {
  return {
    schemaVersion: envelope.schemaVersion,
    agreementId: envelope.agreementId,
    milestoneId: envelope.milestoneId,
    eventType: envelope.eventType,
    actionSequence: envelope.actionSequence,
    evidenceCommitment: envelope.evidenceCommitment,
    previousEventId: envelope.previousEventId,
    policyHash: envelope.policyHash,
    policyVersion: envelope.policyVersion,
  };
}

/** The canonical form of a whole record, for storage, transport and byte-level comparison. */
export function canonicalEnvelope(envelope: EventEnvelope): string {
  return canonicalJson(envelope as unknown as Record<string, unknown>);
}

/** Named rejection reasons. A caller matches on these, never on prose. */
export const ENVELOPE_REASONS = {
  schemaVersion: "unsupported-schema-version",
  eventType: "unknown-event-type",
  malformed: "malformed-field",
  idMismatch: "event-id-mismatch",
  previousMismatch: "broken-previous-event-id",
  sequenceOutOfOrder: "out-of-order-event-sequence",
  agreementMismatch: "agreement-mismatch",
  replayed: "replayed-event",
  observedBeforeOccurred: "observed-before-occurred",
  milestoneRequired: "missing-milestone-id",
  milestoneUnexpected: "unexpected-milestone-id",
} as const;
export type EnvelopeReason = (typeof ENVELOPE_REASONS)[keyof typeof ENVELOPE_REASONS];

export interface EnvelopeVerification {
  ok: boolean;
  /** Empty when `ok`. Every failed check is listed, so one pass reports every defect. */
  reasons: EnvelopeReason[];
}

export interface VerifyContext {
  /** The record immediately before this one for the same agreement, if the chain is being walked. */
  previous?: EventEnvelope | null;
  /** Ids already recorded for this agreement, for replay refusal. */
  seen?: ReadonlyArray<string> | ReadonlySet<string>;
  /** When given, the record must belong to this agreement. */
  agreementId?: string;
  /** When given, the record must carry this event sequence. */
  eventSequence?: number;
}

const AGREEMENT_LEVEL: ReadonlySet<EventType> = new Set<EventType>([
  "AGREEMENT_CREATED",
  "AGREEMENT_SIGNED",
  "AGREEMENT_FUNDED",
  "AGREEMENT_COMPLETED",
]);

/**
 * Verify one record on its own (`seen`/`previous` omitted) or in a chain.
 *
 * On its own it checks the id against the record's own committed fields. Given `previous` it also
 * checks that the link is intact and the sequence advances by exactly one; given `seen` it refuses
 * a replay of a record already in the history.
 */
export function verifyEnvelope(envelope: EventEnvelope, context: VerifyContext = {}): EnvelopeVerification {
  const reasons: EnvelopeReason[] = [];

  if (envelope.schemaVersion !== ENVELOPE_SCHEMA_VERSION) reasons.push(ENVELOPE_REASONS.schemaVersion);
  if (!EVENT_TYPES.includes(envelope.eventType)) reasons.push(ENVELOPE_REASONS.eventType);

  if (!isHex32(envelope.eventId) || !isHex32(envelope.agreementId)) reasons.push(ENVELOPE_REASONS.malformed);
  if (!Number.isInteger(envelope.eventSequence) || envelope.eventSequence < 1) reasons.push(ENVELOPE_REASONS.malformed);
  if (!isIso(envelope.occurredAt) || !isIso(envelope.observedAt)) reasons.push(ENVELOPE_REASONS.malformed);
  if (envelope.previousEventId !== null && !isHex32(envelope.previousEventId)) reasons.push(ENVELOPE_REASONS.malformed);

  if (AGREEMENT_LEVEL.has(envelope.eventType) && envelope.milestoneId !== null) {
    reasons.push(ENVELOPE_REASONS.milestoneUnexpected);
  }
  if (!AGREEMENT_LEVEL.has(envelope.eventType) && envelope.milestoneId === null) {
    reasons.push(ENVELOPE_REASONS.milestoneRequired);
  }

  if (
    isIso(envelope.occurredAt) &&
    isIso(envelope.observedAt) &&
    Date.parse(envelope.observedAt) < Date.parse(envelope.occurredAt)
  ) {
    reasons.push(ENVELOPE_REASONS.observedBeforeOccurred);
  }

  // The commitment itself: does the id follow from the record's own fields?
  if (!reasons.includes(ENVELOPE_REASONS.malformed)) {
    if (computeEventId(envelopeIdFields(envelope)).toLowerCase() !== envelope.eventId.toLowerCase()) {
      reasons.push(ENVELOPE_REASONS.idMismatch);
    }
  }

  if (context.agreementId && context.agreementId.toLowerCase() !== envelope.agreementId.toLowerCase()) {
    reasons.push(ENVELOPE_REASONS.agreementMismatch);
  }
  if (context.eventSequence !== undefined && context.eventSequence !== envelope.eventSequence) {
    reasons.push(ENVELOPE_REASONS.sequenceOutOfOrder);
  }

  if (context.previous === null || (context.previous !== undefined && !context.previous)) {
    if (envelope.eventSequence !== 1) reasons.push(ENVELOPE_REASONS.sequenceOutOfOrder);
    if (envelope.previousEventId !== null) reasons.push(ENVELOPE_REASONS.previousMismatch);
  } else if (context.previous) {
    const previous = context.previous;
    if (previous.agreementId.toLowerCase() !== envelope.agreementId.toLowerCase()) {
      reasons.push(ENVELOPE_REASONS.agreementMismatch);
    }
    if ((envelope.previousEventId ?? "").toLowerCase() !== previous.eventId.toLowerCase()) {
      reasons.push(ENVELOPE_REASONS.previousMismatch);
    }
    if (envelope.eventSequence !== previous.eventSequence + 1) {
      reasons.push(ENVELOPE_REASONS.sequenceOutOfOrder);
    }
  }

  if (context.seen) {
    const seen =
      context.seen instanceof Set ? context.seen : new Set<string>(Array.from(context.seen, (id) => id.toLowerCase()));
    if (seen.has(envelope.eventId.toLowerCase())) reasons.push(ENVELOPE_REASONS.replayed);
  }

  return { ok: reasons.length === 0, reasons };
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export function isHex32(value: unknown): value is Hex {
  return typeof value === "string" && HEX32.test(value);
}

function isIso(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}
