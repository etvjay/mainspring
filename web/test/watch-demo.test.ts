import { describe, expect, it } from "vitest";
import { RECORDED_RUN, splitPercent, watchFrames, watchRunFromApi } from "../src/content/watch-demo";

const PARTIES = {
  payer: "0x9E478941762e6B7B3B1713EE391342bd144fF9b1",
  payee: "0xf821d2a6d58466A374E04985497c8d08aD7eF51d",
  verifier: "0x27A4ea11FD67d3Fc5b1D10a8bcf405E19C9e15bD",
};

/** A run shaped exactly like POST /api/demo/run's response. */
const API_RUN = {
  runId: "demo_0123456789ab",
  chainId: 5042002,
  registry: "0x3ec867e583df3e69a266589c965570b0c29be500",
  explorer: "https://explorer.testnet.arc.io",
  agreementId: `0x${"ab".repeat(32)}`,
  escrowUsdc: "0.02",
  releaseBps: 8_000,
  split: { releasedUsdc: "0.016", refundedUsdc: "0.004" },
  verdict: {
    decision: "release",
    rationale: "Four of five screens were shown at 390px; two of three checks passed.",
    citations: [{ ref: "evidence", excerpt: "none scroll sideways" }],
    model: "zai-org/GLM-5.3-Flash",
  },
  verdictHash: `0x${"cd".repeat(32)}`,
  steps: [
    {
      step: "register",
      actor: "payer",
      status: "done",
      title: "",
      detail: "",
      txHash: `0x${"01".repeat(32)}`,
      data: { registerTx: `0x${"01".repeat(32)}`, blockNumber: 76996343 },
    },
    { step: "open", actor: "payee", status: "done", title: "", detail: "", txHash: `0x${"02".repeat(32)}` },
    { step: "submit", actor: "payee", status: "done", title: "", detail: "", txHash: `0x${"03".repeat(32)}` },
    { step: "store", actor: "walrus", status: "pending", title: "", detail: "", data: { status: "pending" } },
    { step: "verdict", actor: "juror", status: "done", title: "", detail: "", data: {} },
    { step: "sign", actor: "verifier", status: "done", title: "", detail: "", data: {} },
    {
      step: "settle",
      actor: "arc",
      status: "done",
      title: "",
      detail: "",
      txHash: `0x${"04".repeat(32)}`,
      data: { settleTx: `0x${"04".repeat(32)}`, blockNumber: 76996345 },
    },
  ],
  pending: [{ step: "store", reason: "Walrus testnet writes are unavailable" }],
} as const;

describe("the recorded demo script", () => {
  const frames = watchFrames(RECORDED_RUN);

  it("has the seven phases in settlement order", () => {
    expect(frames.map((frame) => frame.id)).toEqual([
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
  });

  it("narrates every frame with the run's own numbers", () => {
    for (const frame of frames) {
      expect(frame.narration.trim().length).toBeGreaterThan(40);
      expect(frame.narration).not.toContain("—");
    }
    expect(frames[0]?.narration).toContain("0.02 USDC");
    expect(frames[8]?.narration).toContain("0.02 USDC is released to the payee");
    expect(frames[8]?.narration).toContain("0 USDC returns to the payer");
  });

  it("keeps the split equal to the escrow", () => {
    const escrow = Number(RECORDED_RUN.escrowUsdc);
    const sum = Number(RECORDED_RUN.releasedUsdc) + Number(RECORDED_RUN.refundedUsdc);
    expect(Math.abs(sum - escrow)).toBeLessThan(1e-9);
    // The recorded settlement released the whole stage: the juror found every requirement met.
    expect(RECORDED_RUN.releaseBps).toBe(10_000);
  });

  it("names a step's transaction as unpublished instead of inventing one", () => {
    // The recorded run carries every transaction, so the missing case is posed explicitly.
    const withoutTxs = watchFrames({ ...RECORDED_RUN, txs: {} });
    const register = withoutTxs[0]?.facts.find((fact) => fact.label === "Register tx");
    expect(register?.kind).toBe("missing");
    expect(register?.value).toBe("not published for this run");

    const settle = frames[8]?.facts.find((fact) => fact.label === "Settle tx");
    expect(settle?.kind).toBe("tx");
    expect(settle?.href).toBe(`${RECORDED_RUN.explorer}/tx/${RECORDED_RUN.txs.settle}`);
  });

  it("reports the Walrus leg as pending with its reason, not as a blob", () => {
    const evidence = frames.find((frame) => frame.id === "evidence");
    expect(evidence?.status).toBe("partial");
    // The pack commitment is on chain; the documents themselves are pending, so the phase is partial.
    expect(frames.find((frame) => frame.id === "pack")?.status).toBe("partial");
    expect(RECORDED_RUN.pack?.committed).toBe(true);
    expect(RECORDED_RUN.pack?.artifacts.every((artifact) => artifact.status === "pending")).toBe(true);
    const walrus = evidence?.facts.find((fact) => fact.label === "Walrus");
    expect(walrus?.value).toBe("pending");
    expect(walrus?.note).toContain("Walrus testnet writes are unavailable");
  });
});

describe("a service run", () => {
  const run = watchRunFromApi(API_RUN);
  const frames = watchFrames(run);

  it("carries the per step transactions the run returned", () => {
    expect(run.source).toBe("service");
    expect(run.txs.register).toBe(`0x${"01".repeat(32)}`);
    expect(run.txs.settle).toBe(`0x${"04".repeat(32)}`);
    expect(frames[0]?.facts[0]?.kind).toBe("tx");
    expect(frames.find((frame) => frame.id === "open")?.facts[0]?.kind).toBe("tx");
    expect(run.blockNumber).toBe(76996345);
  });

  it("shows the juror's own rationale and cites it", () => {
    const juror = frames.find((frame) => frame.id === "juror");
    expect(juror?.narration).toContain("Four of five screens");
    expect(run.verdict?.citations[0]?.excerpt).toBe("none scroll sideways");
    expect(juror?.facts.some((fact) => fact.label === "Model")).toBe(true);
  });

  it("still reports the storage leg as pending", () => {
    expect(frames.find((frame) => frame.id === "evidence")?.status).toBe("partial");
  });
});

describe("the countersignature in the rail", () => {
  const acceptance = {
    state: "pending" as const,
    enforced: true,
    signer: PARTIES.payee,
    termsHash: `0x${"ee".repeat(32)}`,
    at: null,
    txHash: null,
  };
  const waiting = watchRunFromApi({
    ...API_RUN,
    settled: false,
    verdict: undefined,
    verdictHash: undefined,
    acceptance,
    awaitingAcceptance: true,
    steps: API_RUN.steps.filter((step) => step.step === "register" || step.step === "pack"),
  });

  it("shows nothing after the signature as having happened before it", () => {
    const frames = watchFrames(waiting);
    const accept = frames.find((frame) => frame.id === "accept");
    expect(accept?.status).toBe("pending");
    for (const id of ["open", "evidence", "juror", "signature", "settle"]) {
      expect(frames.find((frame) => frame.id === id)?.status).toBe("pending");
    }
    expect(waiting.awaitingAcceptance).toBe(true);
    expect(waiting.acceptance?.signer).toBe(PARTIES.payee);
  });

  it("shows the signature once it lands, and the phases it unlocked", () => {
    const done = watchRunFromApi({ ...API_RUN, acceptance: { ...acceptance, state: "accepted", at: new Date(0).toISOString() } });
    const frames = watchFrames(done);
    expect(frames.find((frame) => frame.id === "accept")?.status).toBe("done");
    expect(frames.find((frame) => frame.id === "open")?.status).toBe("done");
  });

  it("says the registry does not enforce a signature rather than faking one", () => {
    const legacy = watchRunFromApi({
      ...API_RUN,
      acceptance: { ...acceptance, state: "unavailable", enforced: false, reason: "predates payee acceptance" },
    });
    const accept = watchFrames(legacy).find((frame) => frame.id === "accept");
    expect(accept?.status).toBe("pending");
    expect(accept?.narration).toContain("deployed before countersigning");
  });
});

describe("splitPercent", () => {
  it("splits at 8333 bps into 83.33 and 16.67", () => {
    expect(splitPercent(8333)).toEqual({ released: 83.33, refunded: 16.67 });
  });

  it("clamps a nonsense grade into a drawable range", () => {
    expect(splitPercent(20_000)).toEqual({ released: 100, refunded: 0 });
    expect(splitPercent(0)).toEqual({ released: 0, refunded: 100 });
    expect(PARTIES.payer.startsWith("0x")).toBe(true);
  });
});
