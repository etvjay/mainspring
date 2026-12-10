import { describe, expect, it } from "vitest";
import {
  PolicyHashMismatchError,
  type Rubric,
  type VerdictDocument,
  assertRubricMatches,
  evaluatePredicate,
  rubricHash,
  rubricPreimage,
  sourcedEnvelopeCommitment,
  validateRubric,
  verdictDocumentHash,
} from "./policy.ts";

const POLICY = `0x${"a".repeat(64)}` as const;

function rubric(): Rubric {
  return {
    version: 1,
    clauses: [
      {
        id: "c1",
        source: "The client releases the payment when v1.4.0 of etvjay/mainspring ships with a green workflow.",
        kind: "sourced",
        threshold: 1,
        evidence: { fileTypes: [], eventTypes: ["release.published"] },
        check: {
          eventType: "release.published",
          sourceId: "github:etvjay/mainspring",
          assert: [
            { path: "repository", op: "==", value: "etvjay/mainspring" },
            { path: "tag", op: "includes", value: "v1.4.0" },
            { path: "workflowConclusion", op: "==", value: "success" },
          ],
        },
      },
      {
        id: "c2",
        source: "The handover notes must address vendor lock-in, migration downtime and secret rotation.",
        kind: "judgement",
        threshold: 3,
        evidence: { fileTypes: ["md"], eventTypes: [] },
        check: {
          question: "Do the notes address each named risk?",
          bar: "One verbatim quote per risk.",
          risks: ["vendor lock-in", "migration downtime", "secret rotation"],
        },
      },
    ],
  };
}

describe("rubricHash", () => {
  it("is stable across key order", () => {
    const forward = rubric();
    const shuffled: Rubric = {
      clauses: forward.clauses.map((clause) => ({
        ...(clause as unknown as Record<string, unknown>),
        evidence: { eventTypes: [...clause.evidence.eventTypes], fileTypes: [...clause.evidence.fileTypes] },
      })),
      version: 1,
    } as unknown as Rubric;
    // Re-order the keys of the whole document, deep, and confirm the commitment does not move.
    const reversed = reverseKeys(shuffled) as Rubric;
    expect(rubricPreimage(reversed)).toBe(rubricPreimage(forward));
    expect(rubricHash(reversed)).toBe(rubricHash(forward));
    expect(rubricHash(forward)).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("changes when a clause changes", () => {
    const edited = rubric();
    (edited.clauses[0] as { check: { assert: Array<{ value: unknown }> } }).check.assert[1]!.value = "v2.0.0";
    expect(rubricHash(edited)).not.toBe(rubricHash(rubric()));
  });

  it("changes when clause order changes, because order is part of the commitment", () => {
    const swapped = rubric();
    swapped.clauses = [swapped.clauses[1]!, swapped.clauses[0]!];
    expect(rubricHash(swapped)).not.toBe(rubricHash(rubric()));
  });

  it("is the value a registry would store, and refuses a rubric edited after signing", () => {
    const signed = rubric();
    const committed = rubricHash(signed);
    // The chain holds `committed`. The verifier holds the rubric and proves they agree.
    expect(assertRubricMatches(signed, committed)).toBe(committed);

    const tampered = rubric();
    (tampered.clauses[1] as { check: { risks: string[] } }).check.risks = ["vendor lock-in", "migration downtime"];
    (tampered.clauses[1] as { threshold: number }).threshold = 2;
    expect(() => assertRubricMatches(tampered, committed)).toThrow(PolicyHashMismatchError);
  });

  it("keeps the exact preimage recoverable and free of structural whitespace", () => {
    const preimage = rubricPreimage(rubric());
    expect(preimage).toContain("ReactiveEventProtocol/policy-rubric/v1");
    // Whitespace may appear inside a quoted sentence; never between tokens. Stripping the strings
    // leaves the structure alone, and that must be dense.
    expect(preimage.replace(/"(?:[^"\\]|\\.)*"/g, '""')).not.toMatch(/\s/);
    const parsed = JSON.parse(preimage) as { clauses: unknown[]; domain: string; version: number };
    expect(parsed).toHaveProperty("clauses");
    expect(parsed.domain).toBe("ReactiveEventProtocol/policy-rubric/v1");
    expect(parsed.version).toBe(1);
  });
});

describe("validateRubric", () => {
  it("accepts a well-formed rubric", () => {
    expect(validateRubric(rubric())).toEqual([]);
  });

  it("refuses a judgement clause whose threshold disagrees with its risks", () => {
    const broken = rubric();
    (broken.clauses[1] as { threshold: number }).threshold = 1;
    expect(validateRubric(broken).join(" ")).toMatch(/threshold must equal its risk count/);
  });

  it("refuses duplicate ids and an empty rubric", () => {
    const duplicate = rubric();
    (duplicate.clauses[1] as { id: string }).id = "c1";
    expect(validateRubric(duplicate).join(" ")).toMatch(/duplicate id/);
    expect(validateRubric({ version: 1, clauses: [] }).join(" ")).toMatch(/at least one clause/);
  });

  it("refuses a comparison with no value", () => {
    const broken = rubric();
    (broken.clauses[0] as { check: { assert: unknown[] } }).check.assert = [{ path: "tag", op: "==" }];
    expect(validateRubric(broken).join(" ")).toMatch(/== needs a value/);
  });
});

describe("evaluatePredicate", () => {
  const evidence = { metrics: { testsPassing: 12 }, deliverables: ["notes"], tags: ["v1.4.0"] };

  it("compares numbers, absent values and arrays", () => {
    expect(evaluatePredicate({ path: "metrics.testsPassing", op: ">=", value: 10 }, evidence).ok).toBe(true);
    expect(evaluatePredicate({ path: "metrics.testsPassing", op: "<", value: 10 }, evidence).ok).toBe(false);
    expect(evaluatePredicate({ path: "metrics.pageviews", op: ">=", value: 1 }, evidence).ok).toBe(false);
    expect(evaluatePredicate({ path: "deliverables", op: "not-empty" }, evidence).ok).toBe(true);
    expect(evaluatePredicate({ path: "tags", op: "includes", value: "v1.4.0" }, evidence).ok).toBe(true);
    expect(evaluatePredicate({ path: "tags", op: "includes", value: "v9" }, evidence).ok).toBe(false);
  });

  it("fails closed on an unknown operator rather than throwing", () => {
    expect(evaluatePredicate({ path: "metrics.testsPassing", op: "≈" as never, value: 1 }, evidence).ok).toBe(false);
  });
});

describe("sourcedEnvelopeCommitment", () => {
  it("commits identity and claims but not the proof", () => {
    const body = {
      version: 1 as const,
      sourceKind: "webhook" as const,
      sourceId: "github:etvjay/mainspring",
      eventType: "release.published",
      occurredAt: "2026-12-10T10:00:00.000Z",
      claims: { repository: "etvjay/mainspring", tag: "v1.4.0", workflowConclusion: "success" },
    };
    const commitment = sourcedEnvelopeCommitment(body);
    expect(commitment).toMatch(/^0x[0-9a-f]{64}$/);
    expect(sourcedEnvelopeCommitment({ ...body, claims: { ...body.claims, tag: "v1.9.9" } })).not.toBe(commitment);
  });
});

describe("verdictDocumentHash", () => {
  it("hashes only the document's own fields", () => {
    const document: VerdictDocument = {
      schemaVersion: 1,
      agreementId: `0x${"1".repeat(64)}`,
      milestoneId: 0,
      policyHash: POLICY,
      rubricHash: rubricHash(rubric()),
      model: "deterministic-stub/1",
      evaluatedAt: "2026-12-10T10:00:00.000Z",
      approved: true,
      clauses: [{ clauseId: "c1", kind: "mechanical", verdict: "PASS", met: 1, threshold: 1, reason: "ok" }],
    };
    const hash = verdictDocumentHash(document);
    expect(hash).toBe(verdictDocumentHash({ ...document }));
    expect(verdictDocumentHash({ ...document, approved: false })).not.toBe(hash);
  });
});

/** Deep key-order reversal, to prove the commitment does not depend on insertion order. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).reverse();
    return Object.fromEntries(entries.map(([key, entry]) => [key, reverseKeys(entry)]));
  }
  return value;
}
