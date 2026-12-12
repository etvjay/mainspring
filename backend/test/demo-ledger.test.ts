/**
 * The run ledger: what a page may replay, and what it may not.
 *
 * A ledger entry that cannot be looked up is a bug, and one that outlives its truth is worse, so the
 * tests pin identification, eviction and expiry separately.
 */
import { describe, expect, it } from "vitest";
import { createRunLedger, isLedgerRun } from "../src/demo/ledger.js";

const run = (n: number, agreement = n) => ({
  runId: `demo_${String(n).padStart(12, "0")}`,
  agreementId: `0x${String(agreement).padStart(64, "0")}`,
  markers: { n },
});

describe("isLedgerRun", () => {
  it("accepts a run id and a bytes32 agreement id", () => {
    expect(isLedgerRun(run(1))).toBe(true);
  });

  it("refuses anything that cannot be looked up again", () => {
    expect(isLedgerRun({ runId: "demo_1", agreementId: run(1).agreementId })).toBe(false);
    expect(isLedgerRun({ runId: run(1).runId, agreementId: "0x12" })).toBe(false);
    expect(isLedgerRun(null)).toBe(false);
    expect(isLedgerRun("demo_000000000001")).toBe(false);
  });
});

describe("createRunLedger", () => {
  it("records a run and finds it by id and by agreement, case insensitively", () => {
    const ledger = createRunLedger<ReturnType<typeof run>>();
    expect(ledger.record(run(7))).toBe(true);
    expect(ledger.byRunId("DEMO_000000000007")?.markers.n).toBe(7);
    expect(ledger.byAgreementId(run(7).agreementId.toUpperCase().replace("0X", "0x"))?.markers.n).toBe(7);
  });

  it("does not record a result without ids, and does not grow on a refusal", () => {
    const ledger = createRunLedger();
    expect(ledger.record({ runId: "demo_x", agreementId: "0x0" })).toBe(false);
    expect(ledger.size()).toBe(0);
  });

  it("keeps the newest run when an agreement is settled twice", () => {
    const ledger = createRunLedger<ReturnType<typeof run>>();
    ledger.record(run(1, 9));
    ledger.record(run(2, 9));
    expect(ledger.byAgreementId(run(1, 9).agreementId)?.markers.n).toBe(2);
  });

  it("evicts the oldest entry past its capacity", () => {
    const ledger = createRunLedger<ReturnType<typeof run>>({ capacity: 2 });
    ledger.record(run(1));
    ledger.record(run(2));
    ledger.record(run(3));
    expect(ledger.size()).toBe(2);
    expect(ledger.byRunId(run(1).runId)).toBeNull();
    expect(ledger.byRunId(run(3).runId)?.markers.n).toBe(3);
  });

  it("forgets a run past its time to live", () => {
    let now = 1_000_000;
    const ledger = createRunLedger<ReturnType<typeof run>>({ ttlMs: 1_000, now: () => now });
    ledger.record(run(4));
    now += 999;
    expect(ledger.byRunId(run(4).runId)).not.toBeNull();
    now += 2;
    expect(ledger.byRunId(run(4).runId)).toBeNull();
    expect(ledger.size()).toBe(0);
  });
});
