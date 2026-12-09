import type { EvidenceManifest } from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import { evaluateRule, readPath } from "../src/verifier/rules.js";

const manifest: EvidenceManifest = {
  version: 1,
  agreementId: "0x01",
  milestoneId: 0,
  submittedBy: "0xabc",
  submittedAt: "2026-12-09T00:00:00Z",
  deliverables: ["wireframes", "tokens"],
  metrics: { testsPassing: 12, pages: 6 },
};

describe("evaluateRule", () => {
  it("approves when every condition holds", () => {
    const result = evaluateRule(
      {
        all: [
          { field: "metrics.testsPassing", op: ">=", value: 10 },
          { field: "deliverables", op: "not-empty" },
        ],
      },
      manifest,
    );
    expect(result.approved).toBe(true);
    expect(result.conditions).toHaveLength(2);
  });

  it("rejects when one condition fails and reports which", () => {
    const result = evaluateRule({ all: [{ field: "metrics.testsPassing", op: ">=", value: 50 }] }, manifest);
    expect(result.approved).toBe(false);
    expect(result.conditions[0]).toMatchObject({ field: "metrics.testsPassing", actual: 12, ok: false });
  });

  it("supports any-groups", () => {
    const result = evaluateRule(
      {
        any: [
          { field: "metrics.pages", op: ">=", value: 99 },
          { field: "metrics.pages", op: "==", value: 6 },
        ],
      },
      manifest,
    );
    expect(result.approved).toBe(true);
  });

  it("fails closed on an unknown operator", () => {
    const result = evaluateRule({ all: [{ field: "metrics.pages", op: "≈" as never, value: 6 }] }, manifest);
    expect(result.approved).toBe(false);
  });

  it("fails closed on a missing field", () => {
    const result = evaluateRule({ all: [{ field: "metrics.unknown", op: ">=", value: 1 }] }, manifest);
    expect(result.approved).toBe(false);
  });

  it("reads nested paths", () => {
    expect(readPath({ a: { b: [{ c: 2 }] } }, "a.b.0.c")).toBe(2);
    expect(readPath(manifest, "metrics.testsPassing")).toBe(12);
  });
});
