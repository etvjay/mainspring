import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_USDC,
  WIZARD_STEPS,
  addRequirement,
  applyPaste,
  back,
  composedClause,
  dateIn,
  draftBody,
  goTo,
  initialWizard,
  isStepComplete,
  next,
  pastedTitle,
  removeRequirement,
  runPayload,
  setField,
  setRequirement,
  validateStep,
  withTemplate,
} from "../src/lib/wizard";

const PAYER = "0x9E478941762e6B7B3B1713EE391342bd144fF9b1";
const PAYEE = "0xf821d2a6d58466A374E04985497c8d08aD7eF51d";
const CLAUSE =
  "The checkout rebuild is complete when the mobile page does not scroll sideways at 390px and the form is usable one handed, evidenced by a staging link and one screenshot per screen.";

/** Walk a wizard to a complete state, optionally overriding one field on the way. */
function complete(overrides: Partial<Record<string, unknown>> = {}) {
  let state = initialWizard({ payer: PAYER });
  state = setField(state, "title", "Mobile checkout rebuild");
  state = setField(state, "clause", CLAUSE);
  state = setField(state, "payee", PAYEE);
  state = setField(state, "requirements", ["A link to the staging build"]);
  state = setField(state, "evidence", "Deployed to staging; no screen overflows at 390px.");
  for (const [key, value] of Object.entries(overrides)) {
    state = setField(state, key as never, value as never);
  }
  return state;
}

describe("wizard steps", () => {
  it("starts on the agreement, blank, with five steps and no kind to pick", () => {
    const state = initialWizard();
    expect(state.step).toBe("agreement");
    expect(WIZARD_STEPS).toHaveLength(5);
    expect(WIZARD_STEPS.map((step) => step.id)).toEqual(["agreement", "parties", "proof", "escrow", "review"]);
    expect(WIZARD_STEPS.some((step) => step.id === ("kind" as never))).toBe(false);
    // A blank agreement is complete work in progress, not a template someone has to accept first.
    expect(state.data.templateId).toBe("blank");
    expect(state.data.clause).toBe("");
    expect(state.data.title).toBe("");
  });

  it("will not advance past an incomplete step", () => {
    const atAgreement = next(initialWizard());
    expect(atAgreement.step).toBe("agreement");
    expect(next(atAgreement)).toBe(atAgreement);
  });

  it("advances through every step once each is complete", () => {
    let state = complete();
    state = next(state);
    expect(state.step).toBe("parties");
    state = next(state);
    expect(state.step).toBe("proof");
    state = next(state);
    expect(state.step).toBe("escrow");
    state = next(state);
    expect(state.step).toBe("review");
    expect(state.furthest).toBe(WIZARD_STEPS.length - 1);
    expect(isStepComplete("review", state.data)).toBe(true);
  });

  it("goes back one step and refuses to jump past the furthest visited", () => {
    let state = complete();
    state = next(state);
    const atParties = goTo(state, "proof");
    expect(atParties.step).toBe("parties");
    state = setField(state, "payee", PAYEE);
    state = next(state);
    expect(back(state).step).toBe("parties");
  });
});

describe("pasting an agreement both parties already wrote", () => {
  it("keeps their words verbatim and takes the title from the first line", () => {
    const state = initialWizard();
    const pasted = "Website terms\n\nThe site is delivered when every page loads in under two seconds.\n";
    const applied = applyPaste(state, pasted);
    expect(applied.data.clause).toBe("Website terms\n\nThe site is delivered when every page loads in under two seconds.");
    expect(applied.data.title).toBe("Website terms");
    expect(applied.step).toBe(state.step);
  });

  it("does not overwrite a title the visitor already wrote", () => {
    const state = setField(initialWizard(), "title", "Our own title");
    expect(applyPaste(state, "A heading\n\nbody text").data.title).toBe("Our own title");
  });

  it("leaves a long first line as body text rather than inventing a title", () => {
    const long = "x".repeat(140);
    expect(pastedTitle(long)).toBe("");
    expect(pastedTitle("")).toBe("");
    expect(pastedTitle("# Terms of work\nrest")).toBe("Terms of work");
  });

  it("normalises only what a textarea cannot keep", () => {
    const applied = applyPaste(initialWizard(), "\n\nLine one\r\nLine two\n\n");
    expect(applied.data.clause).toBe("Line one\nLine two");
  });
});

describe("wizard validation", () => {
  it("needs two different valid addresses", () => {
    const state = initialWizard();
    expect(validateStep("parties", state.data)).toContain("Enter the paying address.");
    const same = setField(setField(state, "payer", PAYER), "payee", PAYER.toLowerCase());
    expect(validateStep("parties", same.data)).toContain("The payer and the counterparty cannot be the same address.");
    const malformed = setField(same, "payee", "0x123");
    expect(validateStep("parties", malformed.data).some((problem) => problem.includes("40 hex"))).toBe(true);
  });

  it("refuses a fragment for a clause and a run over the API's character cap", () => {
    const state = initialWizard({ payer: PAYER });
    const short = setField(state, "clause", "done");
    expect(validateStep("agreement", short.data).some((problem) => problem.includes("cannot grade a fragment"))).toBe(true);

    const long = setField(setField(state, "title", "Long"), "clause", "x".repeat(2_100));
    expect(validateStep("agreement", long.data).some((problem) => problem.includes("2000"))).toBe(true);
  });

  it("needs one evidence rule and real evidence text", () => {
    const state = initialWizard({ payer: PAYER });
    const noRule = setField(state, "requirements", ["", "  "]);
    expect(validateStep("proof", noRule.data).some((problem) => problem.includes("at least one thing"))).toBe(true);
    const noEvidence = setField(state, "evidence", "abc");
    expect(validateStep("proof", noEvidence.data).some((problem) => problem.includes("five characters"))).toBe(true);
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
    const problems = validateStep("review", initialWizard().data);
    expect(problems.length).toBeGreaterThan(1);
  });
});

describe("wizard data", () => {
  it("keeps the parties when the example changes", () => {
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
    expect(clause).toContain("- A link to the staging build");
    expect(clause).toContain("The stated deadline is 2027-01-31.");
    expect(clause).not.toContain("—");
  });

  it("sends exactly the body POST /api/demo/run takes, waiting for the signature in live mode", () => {
    const state = complete();
    const payload = runPayload(state.data, { awaitSignature: true });
    expect(payload.clause).toBe(composedClause(state.data));
    expect(payload.evidence).toBe(state.data.evidence.trim());
    expect(payload.releaseAmountUsdc).toBe(0.02);
    expect(payload.awaitSignature).toBe(true);
    expect(payload.payee).toBe(PAYEE);
    expect(payload.clause.length).toBeLessThanOrEqual(2_000);
    expect(payload.evidence.length).toBeGreaterThanOrEqual(5);
  });

  it("names no counterparty when the demo party plays that part", () => {
    const payload = runPayload(complete().data, { awaitSignature: false });
    expect(payload.awaitSignature).toBe(false);
    expect(Object.hasOwn(payload, "payee")).toBe(false);
  });

  it("sends a draft body with the network's verifier and lowercase addresses", () => {
    const body = draftBody(complete().data, {
      network: "mainnet",
      payer: PAYER,
      termEpochs: 3,
      agreementEndDays: 15,
    });
    expect(body).toEqual({
      network: "mainnet",
      title: "Mobile checkout rebuild",
      payer: PAYER.toLowerCase(),
      contractor: PAYEE.toLowerCase(),
      verifier: "0xfbddec9af547c5630911ebf0b18626a787561a7c",
      amounts: ["0.02"],
      termEpochs: 3,
      agreementEndDays: 15,
      releaseOnApproval: true,
    });
  });

  it("names the testnet verifier when the draft is for testnet", () => {
    const body = draftBody(complete().data, { network: "testnet", payer: PAYER, termEpochs: 53, agreementEndDays: 14 });
    expect(body.verifier).toBe("0xd1a521f4fd67d3fc5b1d10a8bcf405e19c9e15bd");
    expect(body.network).toBe("testnet");
  });
});
