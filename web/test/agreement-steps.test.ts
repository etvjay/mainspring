import { describe, expect, it } from "vitest";
import { RECORDED_RUN } from "../src/content/watch-demo";
import {
  agreementIdFromLocation,
  agreementSteps,
  agreementSummary,
} from "../src/lib/agreement-steps";

describe("agreement phases", () => {
  const steps = agreementSteps(RECORDED_RUN);

  it("has every phase, each with its own explanation", () => {
    expect(steps.map((step) => step.id)).toEqual([
      "register",
      "deposit",
      "pack",
      "accept",
      "open",
      "evidence",
      "juror",
      "signature",
      "settle",
    ]);
    for (const step of steps) {
      expect(step.what.length).toBeGreaterThan(40);
      expect(step.who.length).toBeGreaterThan(20);
      expect(step.stored.length).toBeGreaterThan(20);
      expect(step.next.length).toBeGreaterThan(10);
      expect(step.what).not.toContain("—");
      expect(step.facts.length).toBeGreaterThan(0);
    }
  });

  it("keeps the pending storage step visible as pending", () => {
    const evidence = steps.find((step) => step.id === "evidence");
    expect(evidence?.status).toBe("partial");
    expect(evidence?.facts.some((fact) => fact.value === "pending")).toBe(true);
  });

  it("marks a refused settlement as refused rather than paid", () => {
    const refused = agreementSteps({ ...RECORDED_RUN, settled: false });
    const settle = refused.find((step) => step.id === "settle");
    expect(settle?.title).toBe("Arc refuses the proof");
    expect(settle?.what).toContain("nothing is paid");
  });

  it("summarises the split from the run", () => {
    const summary = agreementSummary(RECORDED_RUN);
    expect(summary.escrowUsdc).toBe("0.02");
    expect(summary.releaseBps).toBe(10_000);
    expect(summary.settleTx).toBe(RECORDED_RUN.txs.settle);
    expect(Number(summary.releasedUsdc) + Number(summary.refundedUsdc)).toBeCloseTo(0.02, 6);
    // The recorded run is the first one with a real countersignature, and the view says who signed it.
    expect(summary.settled).toBe(true);
    expect(RECORDED_RUN.acceptance?.state).toBe("accepted");
  });
});

describe("agreementIdFromLocation", () => {
  const id = RECORDED_RUN.agreementId;

  it("reads the id from the query", () => {
    expect(agreementIdFromLocation("/app/a/", `?id=${id}`, "/")).toBe(id);
  });

  it("reads the id from the pretty path, with or without a base", () => {
    expect(agreementIdFromLocation(`/app/a/${id}`, "", "/")).toBe(id);
    expect(agreementIdFromLocation(`/mainspring/app/a/${id}/`, "", "/mainspring/")).toBe(id);
    expect(agreementIdFromLocation(`/app/a/${id.toUpperCase().replace("0X", "0x")}`, "", "/")).toBe(id);
  });

  it("returns nothing when there is no agreement in the path", () => {
    expect(agreementIdFromLocation("/app/a/", "", "/")).toBeNull();
    expect(agreementIdFromLocation("/app/a/0x1234", "", "/")).toBeNull();
    expect(agreementIdFromLocation("/somewhere/else", "", "/")).toBeNull();
  });
});
