import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_USDC,
  WIZARD_STEPS,
  addRequirement,
  back,
  composedClause,
  dateIn,
  goTo,
  initialWizard,
  isStepComplete,
  next,
  removeRequirement,
  runPayload,
  setField,
  setRequirement,
  validateStep,
  withTemplate,
} from "../src/lib/wizard";

const PAYER = "0x9E478941762e6B7B3B1713EE391342bd144fF9b1";
const PAYEE = "0xf821d2a6d58466A374E04985497c8d08aD7eF51d";

/** Walk a wizard to a complete state, optionally overriding one field on the way. */
function complete(overrides: Partial<Record<string, unknown>> = {}) {
  let state = initialWizard({ payer: PAYER });
  state = setField(state, "payee", PAYEE);
  for (const [key, value] of Object.entries(overrides)) {
    state = setField(state, key as never, value as never);
  }
  return state;
}

describe("wizard steps", () => {
  it("starts on the first of six steps with the service template prefilled", () => {
    const state = initialWizard();
    expect(state.step).toBe("kind");
    expect(WIZARD_STEPS).toHaveLength(6);
    expect(state.data.templateId).toBe("service");
    expect(state.data.clause.length).toBeGreaterThan(80);
    expect(state.data.requirements.length).toBeGreaterThan(1);
  });

  it("will not advance past an incomplete step", () => {
    const atParties = next(initialWizard());
    expect(atParties.step).toBe("parties");
    expect(next(atParties)).toBe(atParties);
  });

  it("advances through every step once each is complete", () => {
    let state = initialWizard({ payer: PAYER });
    state = next(state);
    expect(state.step).toBe("parties");
    state = setField(state, "payee", PAYEE);
    state = next(state);
    expect(state.step).toBe("clause");
    state = next(state);
    expect(state.step).toBe("evidence");
    state = next(state);
    expect(state.step).toBe("escrow");
    state = next(state);
    expect(state.step).toBe("review");
    expect(state.furthest).toBe(WIZARD_STEPS.length - 1);
    expect(isStepComplete("review", state.data)).toBe(true);
  });

  it("goes back one step and refuses to jump past the furthest visited", () => {
    let state = initialWizard({ payer: PAYER });
    state = setField(state, "payee", PAYEE);
    state = next(state);
    const atParties = goTo(state, "clause");
    expect(atParties.step).toBe("parties");
    state = back(next(next(state)));
    expect(state.step).toBe("clause");
  });
});

describe("wizard validation", () => {
  it("needs two different valid addresses", () => {
    const state = initialWizard();
    expect(validateStep("parties", state.data)).toContain("Enter the paying address.");
    const same = setField(setField(state, "payer", PAYER), "payee", PAYER.toLowerCase());
    expect(validateStep("parties", same.data)).toContain("The payer and the payee cannot be the same address.");
    const malformed = setField(same, "payee", "0x123");
    expect(validateStep("parties", malformed.data).some((problem) => problem.includes("40 hex"))).toBe(true);
  });

  it("refuses a fragment for a clause and a run over the API's character cap", () => {
    const state = initialWizard({ payer: PAYER });
    const short = setField(state, "clause", "done");
    expect(validateStep("clause", short.data).some((problem) => problem.includes("at least a sentence"))).toBe(true);

    const long = setField(state, "clause", "x".repeat(2_100));
    expect(validateStep("clause", long.data).some((problem) => problem.includes("2000"))).toBe(true);
  });

  it("needs one evidence rule and real evidence text", () => {
    const state = initialWizard({ payer: PAYER });
    const noRule = setField(state, "requirements", ["", "  "]);
    expect(validateStep("evidence", noRule.data).some((problem) => problem.includes("at least one thing"))).toBe(true);
    const noEvidence = setField(state, "evidence", "abc");
    expect(validateStep("evidence", noEvidence.data).some((problem) => problem.includes("five characters"))).toBe(true);
  });

  it("caps the escrow at the API's per run maximum and refuses a past due date", () => {
    const state = initialWizard({ payer: PAYER });
    const tooMuch = setField(state, "amountUsdc", String(MAX_AMOUNT_USDC * 2));
    expect(validateStep("escrow", tooMuch.data).some((problem) => problem.includes("at most 0.05"))).toBe(true);

    const past = setField(state, "dueDate", "2020-01-01");
    expect(validateStep("escrow", past.data)).toContain("The due date cannot be in the past.");

    const fine = setField(setField(state, "amountUsdc", "0.01"), "dueDate", dateIn(7));
    expect(validateStep("escrow", fine.data)).toEqual([]);
  });

  it("reports every earlier problem at the review step", () => {
    const state = initialWizard();
    const problems = validateStep("review", state.data);
    expect(problems.length).toBeGreaterThan(1);
  });
});

describe("wizard data", () => {
  it("keeps the parties when the template changes", () => {
    const state = complete();
    const switched = withTemplate(state, "freelance");
    expect(switched.data.templateId).toBe("freelance");
    expect(switched.data.payer).toBe(PAYER);
    expect(switched.data.payee).toBe(PAYEE);
    expect(switched.data.title).toBe("Quarterly brand illustration set");
  });

  it("adds and removes evidence rules without ever leaving none", () => {
    let state = initialWizard();
    const before = state.data.requirements.length;
    state = addRequirement(state);
    expect(state.data.requirements).toHaveLength(before + 1);
    state = setRequirement(state, before, "A delivery report");
    expect(state.data.requirements[before]).toBe("A delivery report");
    for (let i = 0; i < before + 5; i++) state = removeRequirement(state, 0);
    expect(state.data.requirements).toHaveLength(1);
  });

  it("composes the clause the juror reads, including the evidence rule and the deadline", () => {
    const state = complete({ dueDate: "2027-01-31" });
    const clause = composedClause(state.data);
    expect(clause.startsWith(state.data.title)).toBe(true);
    expect(clause).toContain("What the payee must submit:");
    expect(clause).toContain("- A link to the rebuilt page running on staging");
    expect(clause).toContain("The stated deadline is 2027-01-31.");
    expect(clause).not.toContain("—");
  });

  it("sends exactly the body POST /api/demo/run takes", () => {
    const state = complete();
    const payload = runPayload(state.data);
    expect(payload.clause).toBe(composedClause(state.data));
    expect(payload.evidence).toBe(state.data.evidence.trim());
    expect(payload.releaseAmountUsdc).toBe(0.02);
    expect(payload.clause.length).toBeLessThanOrEqual(2_000);
    expect(payload.evidence.length).toBeGreaterThanOrEqual(5);
  });
});
