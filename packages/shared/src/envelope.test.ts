import { describe, expect, it } from "vitest";
import {
  ENVELOPE_REASONS,
  ENVELOPE_SCHEMA_VERSION,
  EVENT_TYPES,
  type EventEnvelope,
  canonicalJson,
  computeEventId,
  envelopeIdFields,
  eventIdPreimage,
  verifyEnvelope,
} from "./envelope.ts";
import type { Hex } from "./types.ts";

const AGREEMENT = `0x${"a1".repeat(32)}` as Hex;
const POLICY = `0x${"b2".repeat(32)}` as Hex;
const EVIDENCE = `0x${"c3".repeat(32)}` as Hex;

function fields(overrides: Partial<ReturnType<typeof base>> = {}) {
  return { ...base(), ...overrides };
}

function base() {
  return {
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    agreementId: AGREEMENT,
    milestoneId: 0 as number | null,
    eventType: "MILESTONE_SUBMITTED" as const,
    actionSequence: 1 as number | null,
    evidenceCommitment: EVIDENCE as Hex | null,
    previousEventId: null as Hex | null,
    policyHash: POLICY as Hex | null,
    policyVersion: 1 as number | null,
  };
}

/** A complete, self-consistent record. */
function envelope(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  const committed = fields();
  const record: EventEnvelope = {
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    eventId: computeEventId(committed),
    agreementId: AGREEMENT,
    milestoneId: 0,
    eventType: "MILESTONE_SUBMITTED",
    eventSequence: 1,
    actionSequence: 1,
    previousEventId: null,
    occurredAt: "2026-12-10T09:00:00.000Z",
    observedAt: "2026-12-10T09:00:01.000Z",
    sourceKind: "chain",
    sourceId: `0x${"d4".repeat(32)}` as Hex,
    sourceProof: "arc:5042002:tx:3",
    evidenceCommitment: EVIDENCE,
    evidenceRefs: [],
    policyHash: POLICY,
    policyVersion: 1,
    visibility: "public",
  };
  return { ...record, ...overrides };
}

/** Recompute the id after mutating committed fields — what a careful writer does. */
function reidentify(record: EventEnvelope): EventEnvelope {
  return { ...record, eventId: computeEventId(envelopeIdFields(record)) };
}

describe("canonical JSON", () => {
  it("is stable across key order", () => {
    const a = { zeta: 1, alpha: "x", middle: [1, 2, 3] };
    const b = { middle: [1, 2, 3], alpha: "x", zeta: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalJson(a)).toBe('{"alpha":"x","middle":[1,2,3],"zeta":1}');
  });

  it("emits no whitespace and keeps nulls", () => {
    expect(canonicalJson({ b: null, a: true })).toBe('{"a":true,"b":null}');
  });

  it("sorts nested object keys too", () => {
    expect(canonicalJson({ outer: { b: 1, a: 2 } })).toBe('{"outer":{"a":2,"b":1}}');
  });

  it("refuses a field that would silently vanish", () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(/undefined/);
    expect(() => canonicalJson({ a: 1.5 })).toThrow(/non-integer/);
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow(/non-finite/);
  });

  it("orders top-level keys the same however the object was built", () => {
    const forward = Object.fromEntries(["schemaVersion", "agreementId", "eventType"].map((k, i) => [k, i] as const));
    const backward = Object.fromEntries(
      ["schemaVersion", "agreementId", "eventType"].reverse().map((k) => [k, forward[k]] as const),
    );
    expect(canonicalJson(forward)).toBe(canonicalJson(backward));
  });
});

describe("event ids", () => {
  it("derives the same id twice for the same logical event", () => {
    expect(computeEventId(fields())).toBe(computeEventId(fields()));
  });

  it("does not depend on the order the fields object was built in", () => {
    const ordered = fields();
    const shuffled = Object.fromEntries(Object.entries(ordered).reverse()) as ReturnType<typeof base>;
    expect(computeEventId(shuffled)).toBe(computeEventId(ordered));
  });

  it("is case-insensitive over hex fields", () => {
    expect(computeEventId(fields({ agreementId: AGREEMENT.toUpperCase().replace("0X", "0x") as Hex }))).toBe(
      computeEventId(fields()),
    );
  });

  it("changes when a committed field is tampered with", () => {
    const original = computeEventId(fields());
    expect(computeEventId(fields({ evidenceCommitment: `0x${"ee".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ actionSequence: 2 }))).not.toBe(original);
    expect(computeEventId(fields({ previousEventId: `0x${"ff".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ policyHash: `0x${"11".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ eventType: "MILESTONE_VERIFIED" }))).not.toBe(original);
    expect(computeEventId(fields({ milestoneId: 1 }))).not.toBe(original);
  });

  it("excludes the observation clock and the carrier from the preimage", () => {
    // The preimage names its fields explicitly, so a local clock or a tx hash can never leak in.
    const preimage = eventIdPreimage(fields());
    for (const excluded of ["observedAt", "occurredAt", "sourceId", "sourceProof", "eventSequence", "evidenceRefs"]) {
      expect(preimage).not.toContain(`"${excluded}"`);
    }
    expect(preimage).toContain('"domain":"ReactiveEventProtocol/event-envelope/v1"');
  });

  it("pins one worked example, so a refactor cannot quietly change the scheme", () => {
    // Cross-checked with an independent Python keccak over the printed preimage; see
    // docs/spec.md §5 for the preimage. This is a regression pin, not the source of truth.
    expect(eventIdPreimage(fields())).toBe(
      '{"actionSequence":1,"agreementId":"0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",' +
        '"domain":"ReactiveEventProtocol/event-envelope/v1","eventType":"MILESTONE_SUBMITTED",' +
        '"evidenceCommitment":"0xc3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3",' +
        '"milestoneId":0,' +
        '"policyHash":"0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2",' +
        '"policyVersion":1,"previousEventId":null,"schemaVersion":1}',
    );
    expect(computeEventId(fields())).toBe(computeEventId(fields()));
  });

  it("does not depend on the order the fields object was built in", () => {
    const ordered = fields();
    const shuffled = Object.fromEntries(Object.entries(ordered).reverse()) as ReturnType<typeof base>;
    expect(computeEventId(shuffled)).toBe(computeEventId(ordered));
  });

  it("is case-insensitive over hex fields", () => {
    expect(computeEventId(fields({ agreementId: AGREEMENT.toUpperCase().replace("0X", "0x") as Hex }))).toBe(
      computeEventId(fields()),
    );
  });

  it("changes when a committed field is tampered with", () => {
    const original = computeEventId(fields());
    expect(computeEventId(fields({ evidenceCommitment: `0x${"ee".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ actionSequence: 2 }))).not.toBe(original);
    expect(computeEventId(fields({ previousEventId: `0x${"ff".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ policyHash: `0x${"11".repeat(32)}` }))).not.toBe(original);
    expect(computeEventId(fields({ eventType: "MILESTONE_VERIFIED" }))).not.toBe(original);
    expect(computeEventId(fields({ milestoneId: 1 }))).not.toBe(original);
  });

  it("excludes the observation clock and the carrier from the preimage", () => {
    // The preimage names its fields explicitly, so a local clock or a tx hash can never leak in.
    const preimage = eventIdPreimage(fields());
    for (const excluded of ["observedAt", "occurredAt", "sourceId", "sourceProof", "eventSequence", "evidenceRefs"]) {
      expect(preimage).not.toContain(`"${excluded}"`);
    }
    expect(preimage).toContain('"domain":"ReactiveEventProtocol/event-envelope/v1"');
  });

  it("pins one worked example, so a refactor cannot quietly change the scheme", () => {
    // Cross-checked with an independent Python keccak over the printed preimage; see
    // docs/spec.md §5 for the preimage. This is a regression pin, not the source of truth.
    expect(eventIdPreimage(fields())).toBe(
      '{"actionSequence":1,"agreementId":"0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",' +
        '"domain":"ReactiveEventProtocol/event-envelope/v1","eventType":"MILESTONE_SUBMITTED",' +
        '"evidenceCommitment":"0xc3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3",' +
        '"milestoneId":0,' +
        '"policyHash":"0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2",' +
        '"policyVersion":1,"previousEventId":null,"schemaVersion":1}',
    );
    expect(computeEventId(fields())).toBe("0xf6a545c988bb8fa1b5784ee6429467d7c28dda1359624099831ee7aa410d89f0");
  });
});

describe("verifyEnvelope", () => {
  it("accepts a well-formed head record", () => {
    expect(verifyEnvelope(envelope())).toEqual({ ok: true, reasons: [] });
  });

  it("rejects a tampered field by id mismatch", () => {
    const tampered = { ...envelope(), evidenceCommitment: `0x${"ee".repeat(32)}` as Hex };
    const result = verifyEnvelope(tampered);
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain(ENVELOPE_REASONS.idMismatch);
  });

  it("rejects an unknown schema version and event type", () => {
    const wrongVersion = { ...envelope(), schemaVersion: 2 } as unknown as EventEnvelope;
    expect(verifyEnvelope(wrongVersion).reasons).toContain(ENVELOPE_REASONS.schemaVersion);

    const wrongType = { ...envelope(), eventType: "SOMETHING_ELSE" } as unknown as EventEnvelope;
    expect(verifyEnvelope(wrongType).reasons).toContain(ENVELOPE_REASONS.eventType);
  });

  it("rejects an out-of-order eventSequence", () => {
    const second = reidentify({ ...envelope(), eventSequence: 3, previousEventId: envelope().eventId });
    const result = verifyEnvelope(second, { previous: envelope(), eventSequence: 2 });
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain(ENVELOPE_REASONS.sequenceOutOfOrder);
  });

  it("rejects a broken previousEventId link", () => {
    const second = reidentify({
      ...envelope(),
      eventSequence: 2,
      previousEventId: `0x${"99".repeat(32)}` as Hex,
    });
    const result = verifyEnvelope(second, { previous: envelope() });
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain(ENVELOPE_REASONS.previousMismatch);
  });

  it("refuses a replay of a full record", () => {
    const record = envelope();
    const result = verifyEnvelope(record, { seen: [record.eventId] });
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain(ENVELOPE_REASONS.replayed);
  });

  it("refuses a record that claims to be the first while a head already exists", () => {
    const impostor = reidentify({ ...envelope(), eventSequence: 1, previousEventId: null });
    const result = verifyEnvelope(impostor, { previous: envelope() });
    expect(result.reasons).toContain(ENVELOPE_REASONS.previousMismatch);
    expect(result.reasons).toContain(ENVELOPE_REASONS.sequenceOutOfOrder);
  });

  it("refuses a record numbered first that carries a predecessor link", () => {
    const stray = reidentify({ ...envelope(), eventSequence: 1, previousEventId: `0x${"77".repeat(32)}` as Hex });
    const result = verifyEnvelope(stray, { previous: null });
    expect(result.reasons).toContain(ENVELOPE_REASONS.previousMismatch);
  });

  it("requires a milestoneId on a milestone event and forbids one on an agreement event", () => {
    const milestoneWithout = reidentify({ ...envelope(), milestoneId: null });
    expect(verifyEnvelope(milestoneWithout).reasons).toContain(ENVELOPE_REASONS.milestoneRequired);

    const created = reidentify({
      ...envelope(),
      eventType: "AGREEMENT_CREATED",
      milestoneId: 0,
      actionSequence: null,
      evidenceCommitment: null,
    });
    expect(verifyEnvelope(created).reasons).toContain(ENVELOPE_REASONS.milestoneUnexpected);
  });

  it("reports every defect in one pass", () => {
    const broken = {
      ...envelope(),
      schemaVersion: 9,
      eventType: "NOPE",
      eventId: "0xdeadbeef",
    } as unknown as EventEnvelope;
    const result = verifyEnvelope(broken);
    expect(result.ok).toBe(false);
    expect(result.reasons.length).toBeGreaterThan(2);
  });
});

describe("the nine event types", () => {
  it("are exactly the spec's nine", () => {
    expect(EVENT_TYPES).toHaveLength(9);
    expect([...EVENT_TYPES]).toEqual([
      "AGREEMENT_CREATED",
      "AGREEMENT_SIGNED",
      "AGREEMENT_FUNDED",
      "MILESTONE_SUBMITTED",
      "MILESTONE_VERIFIED",
      "MILESTONE_REJECTED",
      "PAYMENT_EXECUTED",
      "AGREEMENT_ADVANCED",
      "AGREEMENT_COMPLETED",
    ]);
  });

  it("gives every type a distinct id for otherwise identical fields", () => {
    const ids = new Set(EVENT_TYPES.map((eventType) => computeEventId(fields({ eventType }))));
    expect(ids.size).toBe(EVENT_TYPES.length);
  });
});
