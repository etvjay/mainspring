/**
 * The demo runner, proven without a chain: a fake Arc client that records every call, and a fake
 * juror that returns a chosen grade. The point of these tests is the split — what the verifier signs
 * (eleven fields) is not what `attestGraded` accepts (nine) — plus the guards that keep a public
 * endpoint from draining a demo wallet.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ATTESTATION_TYPES } from "@mainspring/shared";
import { recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { type DemoChain, DemoRefusal, createDemoRunner } from "../src/demo/run.js";
import { GRADED_ATTESTATION_TYPEHASH, GRADED_ATTESTATION_TYPES } from "../src/juror/index.js";

// Well-known anvil keys: fixed identities, no funds, safe to commit.
const KEYS = {
  payer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  payee: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  verifier: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
} as const;
const ADDRESSES = {
  payer: privateKeyToAccount(KEYS.payer).address,
  payee: privateKeyToAccount(KEYS.payee).address,
  verifier: privateKeyToAccount(KEYS.verifier).address,
};
const REGISTRY = "0x3ec867e583df3e69a266589c965570b0c29be500" as const;
const CLAUSE =
  "The checkout rebuild is accepted when the mobile page does not scroll horizontally at 390px, the form is usable one-handed, and LCP on 4G is under 2.5s.";
const EVIDENCE =
  "Deployed to staging. Lighthouse reports LCP 2.1s on a throttled 4G profile; the form fits one-handed at 390px; no horizontal overflow on any of the five tested screens.";

interface Recorded {
  registered?: { agreementId: string; policy: { policyHash: string; amounts: bigint[]; agreementEnd: bigint } };
  graded?: { att: Record<string, unknown>; signature: string };
  plain?: { att: Record<string, unknown>; signature: string };
  accepts: Array<{ signer: string; agreementId: string; termsHash: string }>;
  packed?: { agreementId: string; packHash: string };
  /** Set when the payee's own transaction was recorded outside the runner. */
  acceptedOnChain: boolean;
  withdraws: string[];
}

/** `acceptance` is the registry's capability, not the runner's: false is a registry built before the gate. */
function fakeChain(options: { chainId?: number; graded?: boolean; acceptance?: boolean } = {}) {
  const record: Recorded = { accepts: [], acceptedOnChain: false, withdraws: [] };
  let n = 0;
  const tx = () => {
    n += 1;
    return { hash: `0x${String(n).padStart(64, "0")}` as `0x${string}`, blockNumber: 100 + n };
  };
  let sequence = 1n;
  const chain: DemoChain = {
    chainId: options.chainId ?? 5042002,
    registry: REGISTRY,
    usdc: "0x3600000000000000000000000000000000000000",
    gradedTypehash: async () => (options.graded === false ? ("0xdead" as `0x${string}`) : GRADED_ATTESTATION_TYPEHASH),
    usdcBalance: async () => 1_000_000n,
    approveUsdc: async () => tx(),
    registerAgreement: async (_key, args) => {
      record.registered = { agreementId: args.agreementId, policy: args.policy };
      return tx();
    },
    supportsAcceptance: async () => options.acceptance ?? true,
    acceptedAt: async () => (record.acceptedOnChain || record.accepts.length > 0 ? 1 : 0),
    acceptAgreement: async (key, agreementId, termsHash) => {
      record.accepts.push({ signer: privateKeyToAccount(key).address, agreementId, termsHash });
      return tx();
    },
    commitDocumentPack: async (_key, agreementId, packHash) => {
      record.packed = { agreementId, packHash };
      return tx();
    },
    openStage: async () => {
      // The contract refuses every payee action until the countersignature lands. The fake enforces
      // the same order so a run that skipped the acceptance step fails here, not on a live chain.
      if ((options.acceptance ?? true) && record.accepts.length === 0 && !record.acceptedOnChain) {
        throw new Error("NotAccepted");
      }
      return tx();
    },
    submitEvidence: async () => {
      sequence = 2n;
      return tx();
    },
    policyOf: async () => ({ hash: record.registered!.policy.policyHash as `0x${string}`, version: 1 }),
    nextSequence: async () => sequence + 1n,
    agreementLogs: async () => [],
    attestGraded: async (_key, att, signature) => {
      record.graded = { att: att as unknown as Record<string, unknown>, signature };
      return tx();
    },
    attestSigned: async (_key, att, signature) => {
      record.plain = { att: att as unknown as Record<string, unknown>, signature };
      return tx();
    },
    withdraw: async (key) => {
      record.withdraws.push(privateKeyToAccount(key).address);
      return tx();
    },
  };
  /** What the payee's own wallet does: the acceptance lands on chain without the runner sending it. */
  const acceptOnChain = (): void => {
    record.acceptedOnChain = true;
  };
  return { chain, record, acceptOnChain };
}

const verdict = (decision: "release_full" | "release_partial" | "reject", releaseBps: number) => ({
  verdict: {
    decision,
    releaseBps,
    rationale:
      "The page meets the clause on speed and one-handed use; the horizontal-overflow claim is only partly evidenced.",
    citations: [{ evidenceRef: "evidence", excerpt: "no horizontal overflow on any of the five tested screens" }],
    confidence: 0.82,
    model: "test-model",
    modelVersion: "1",
    promptVersion: "v-test",
    adjudicatedAt: new Date(0).toISOString(),
  },
  grounding: { status: "grounded", checked: 2, failed: [] },
  content: { json: "{}", hash: `0x${"ab".repeat(32)}` as `0x${string}`, contentType: "application/json" as const },
});

const runner = (overrides: Partial<Parameters<typeof createDemoRunner>[1]> = {}, chainOptions = {}) => {
  const { chain, record, acceptOnChain } = fakeChain(chainOptions);
  const runner = createDemoRunner(
    {
      chain,
      adjudicate: async () => verdict("release_partial", 7_500) as never,
      keys: KEYS,
      explorer: "https://explorer.testnet.arc.io",
      now: () => 1_800_000_000_000,
    },
    overrides,
  );
  return { runner, record, acceptOnChain };
};

describe("the demo runner", () => {
  it("runs register → open → submit → grade → sign → settle and pays the graded split", async () => {
    const { runner: r, record } = runner();
    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });

    expect(result.steps.map((step) => step.step)).toEqual([
      "register",
      "pack",
      "accept",
      "open",
      "submit",
      "store",
      "verdict",
      "sign",
      "settle",
    ]);
    // The payee's own account signed the terms hash the payer registered, before anything opened.
    expect(record.accepts).toEqual([
      { signer: ADDRESSES.payee, agreementId: result.agreementId, termsHash: result.policyHash },
    ]);
    expect(result.acceptance.state).toBe("accepted");
    expect(result.acceptance.signer).toBe(ADDRESSES.payee);
    expect(result.steps.find((step) => step.step === "store")?.status).toBe("pending");
    expect(result.pending[0]?.step).toBe("store");
    expect(result.releaseBps).toBe(7_500);
    expect(result.split).toEqual({ releasedUsdc: "0.015", refundedUsdc: "0.005" });
    expect(result.settled).toBe(true);
    expect(result.escrowUsdc).toBe("0.02");
    // The claim legs ran for both parties: 75% to the payee, 25% back to the payer.
    expect(record.withdraws).toEqual([ADDRESSES.payee, ADDRESSES.payer]);
    // The web reads the claim hashes out of the settlement step's data.
    const settle = result.steps.find((step) => step.step === "settle");
    const claims = settle?.data?.claims as Array<{ actor: string; txHash?: string }>;
    expect(claims.map((claim) => claim.actor)).toEqual(["payee", "payer"]);
    expect(claims.every((claim) => Boolean(claim.txHash))).toBe(true);
  });

  it("signs eleven fields but calls attestGraded with nine", async () => {
    const { runner: r, record } = runner();
    await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const graded = record.graded!;

    expect(Object.keys(graded.att).sort()).toEqual(
      [
        "action",
        "actionSequence",
        "agreementId",
        "deadline",
        "eventId",
        "evidenceHash",
        "milestoneId",
        "releaseBps",
        "verdictHash",
      ].sort(),
    );
    expect(graded.att).not.toHaveProperty("policyHash");
    expect(graded.att).not.toHaveProperty("policyVersion");

    // The signature is over the eleven-field struct and recovers the verifier's own address.
    const signer = await result_signature_message(graded.att, record.registered!.policy.policyHash, graded.signature);
    expect(signer).toBe(ADDRESSES.verifier);
  });

  it("uses the plain attestation for a rejection and pays nothing", async () => {
    const { chain, record } = fakeChain();
    const r = createDemoRunner(
      {
        chain,
        adjudicate: async () => verdict("reject", 0) as never,
        keys: KEYS,
        explorer: "https://explorer.testnet.arc.io",
        now: () => 1_800_000_000_000,
      },
      {},
    );
    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    expect(result.settled).toBe(false);
    expect(result.split).toEqual({ releasedUsdc: "0", refundedUsdc: "0" });
    expect(record.plain).toBeDefined();
    expect(record.graded).toBeUndefined();
    expect(record.withdraws).toEqual([]);

    // `attest` verifies the frozen nine-field digest, so a rejection must be signed that way.
    const recovered = await recoverTypedDataAddress({
      domain: {
        name: "ReactiveEventProtocol",
        version: "1",
        chainId: 5042002,
        verifyingContract: REGISTRY,
      } as never,
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation",
      message: { ...record.plain!.att, policyHash: record.registered!.policy.policyHash, policyVersion: 1 } as never,
      signature: record.plain!.signature as `0x${string}`,
    });
    expect(recovered).toBe(ADDRESSES.verifier);
  });

  it("refuses Arc mainnet and any chain that is not 5042002", async () => {
    const { runner: r } = runner({}, { chainId: 5042 });
    await expect(r.run({ clause: CLAUSE, evidence: EVIDENCE })).rejects.toThrow(/testnet only/);
  });

  it("refuses an escrow above the tiny cap", async () => {
    const { runner: r } = runner();
    await expect(r.run({ clause: CLAUSE, evidence: EVIDENCE, releaseAmountUsdc: 0.2 })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("refuses a registry with no graded settlement rather than taking the escrow", async () => {
    const { runner: r } = runner({}, { graded: false });
    await expect(r.run({ clause: CLAUSE, evidence: EVIDENCE })).rejects.toBeInstanceOf(DemoRefusal);
  });

  it("limits one IP and caps concurrency", async () => {
    const { runner: r } = runner({ runsPerIpPerHour: 1 });
    await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "9.9.9.9" });
    await expect(r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "9.9.9.9" })).rejects.toMatchObject({
      status: 429,
    });
    // A different IP is unaffected.
    await expect(r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "8.8.8.8" })).resolves.toBeTruthy();
  });

  it("records the counterparty the agreement names, not the service's payee", async () => {
    // The acceptance endpoint checks a signature against the run's payee. Recording the service's own
    // address here would refuse the very wallet the agreement names, after it had already signed.
    const { runner: r } = runner();
    const visitor = "0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5" as const;
    const waiting = await r.run(
      { clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true, payee: visitor },
      { ip: "1.2.3.4" },
    );
    expect(waiting.actors.payee).toBe(visitor);
    expect(waiting.acceptance.signer).toBe(visitor);
  });

  it("stops after funding when asked to wait for the counterparty", async () => {
    const { runner: r, record } = runner();
    const waiting = await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }, { ip: "1.2.3.4" });

    expect(waiting.awaitingAcceptance).toBe(true);
    expect(waiting.settled).toBe(false);
    expect(waiting.steps.map((step) => step.step)).toEqual(["register", "pack", "accept"]);
    expect(waiting.steps.find((step) => step.step === "accept")?.status).toBe("pending");
    expect(waiting.acceptance).toMatchObject({ state: "pending", enforced: true, signer: ADDRESSES.payee });
    expect(waiting.termsHash).toBe(waiting.policyHash);
    expect(waiting.verdictHash).toBeNull();
    // Nothing signed, nothing opened, nothing paid.
    expect(record.accepts).toEqual([]);
    expect(record.withdraws).toEqual([]);

    const done = await r.complete(waiting);
    expect(done.awaitingAcceptance).toBe(false);
    expect(done.settled).toBe(true);
    expect(done.steps.map((step) => step.step)).toEqual([
      "register",
      "pack",
      "accept",
      "open",
      "submit",
      "store",
      "verdict",
      "sign",
      "settle",
    ]);
    expect(record.accepts).toHaveLength(1);
    // The agreement id is the one already registered: completing never registers a second time.
    expect(done.agreementId).toBe(waiting.agreementId);
    expect(record.registered?.agreementId).toBe(waiting.agreementId);
  });

  it("records the payee's own transaction when they signed from their wallet", async () => {
    const { runner: r, record, acceptOnChain } = runner();
    const waiting = await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }, { ip: "1.2.3.4" });
    const ownTx = `0x${"5e".repeat(32)}` as `0x${string}`;
    // A transaction id the chain does not back is refused, not recorded.
    await expect(r.complete(waiting, { acceptedTxHash: ownTx })).rejects.toMatchObject({ status: 409 });
    acceptOnChain();
    const done = await r.complete(waiting, { acceptedTxHash: ownTx });

    expect(done.acceptance.txHash).toBe(ownTx);
    expect(done.acceptance.state).toBe("accepted");
    const accept = done.steps.find((step) => step.step === "accept");
    expect(accept?.txHash).toBe(ownTx);
    expect(accept?.data?.sentByPayeeWallet).toBe(true);
    // The service did not sign on the payee's behalf; it only relayed what the payee sent.
    expect(record.accepts).toEqual([]);
  });

  it("says acceptance is not enforced when the registry predates it", async () => {
    const { runner: r } = runner({}, { acceptance: false });
    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    expect(result.acceptance).toMatchObject({ state: "unavailable", enforced: false });
    expect(result.acceptance.reason).toMatch(/predates payee acceptance/);
    expect(result.steps.find((step) => step.step === "accept")?.status).toBe("pending");
    // The rest of the run is unaffected: this is the live registry's path, not a broken one.
    expect(result.settled).toBe(true);
  });

  it("refuses a second completion and a declined agreement", async () => {
    const { runner: r } = runner();
    const waiting = await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }, { ip: "1.2.3.4" });
    const declined = { ...waiting, acceptance: { ...waiting.acceptance, state: "declined" as const } };
    await expect(r.complete(declined)).rejects.toMatchObject({ status: 409 });
    const done = await r.complete(await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }));
    await expect(r.complete(done)).rejects.toMatchObject({ status: 409 });
  });

  it("never returns key material", async () => {
    const made = runner();
    const result = await made.runner.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const text = JSON.stringify(result);
    for (const key of Object.values(KEYS)) expect(text).not.toContain(key.slice(2));
  });
});

function result_signature_message(
  att: Record<string, unknown>,
  policyHash: string,
  signature: string,
): Promise<string> {
  return recoverTypedDataAddress({
    domain: {
      name: "ReactiveEventProtocol",
      version: "1",
      chainId: 5042002,
      verifyingContract: REGISTRY,
    } as never,
    types: GRADED_ATTESTATION_TYPES,
    primaryType: "GradedEventAttestation",
    message: { ...att, policyHash, policyVersion: 1 } as never,
    signature: signature as `0x${string}`,
  });
}

describe("POST /api/demo/run", () => {
  const base = {
    registry: REGISTRY,
    draftAgreement: async () => ({}),
    createAgreement: async () => ({}),
    uploadEvidence: async () => ({}),
    submitEvidence: async () => ({}),
    commitEvidence: async () => ({}),
    evaluate: async () => ({}),
    compilePolicy: async () => ({}),
    walrusClock: async () => ({}),
    demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: REGISTRY }),
    listAgreements: () => ({}),
    getAgreement: () => ({}),
    receipts: () => ({}),
    getReceipt: () => ({}),
  };

  const listen = async (handlers: Record<string, unknown>) => {
    const api = createApi(handlers as never, null, 0, { apiTokens: { admin: "admin-token" } });
    const server = api.server.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  };

  it("is reachable with no token, so the site can call it", async () => {
    let seen: { body: unknown; ip: string } | null = null;
    const { server, base: url } = await listen({
      ...base,
      demoRun: async (body: Record<string, unknown>, meta: { ip: string }) => {
        seen = { body, ip: meta.ip };
        return { ok: true, steps: [] };
      },
    });
    try {
      const response = await fetch(`${url}/api/demo/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clause: CLAUSE, evidence: EVIDENCE }),
      });
      expect(response.status).toBe(200);
      expect(seen).not.toBeNull();
      expect((seen!.body as Record<string, unknown>).clause).toBe(CLAUSE);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("opens the counterparty acceptance route and refuses a malformed agreement id", async () => {
    const seen: Array<{ agreementId: string; body: Record<string, unknown> }> = [];
    const { server, base: url } = await listen({
      ...base,
      demoAcceptance: async (agreementId: string, body: Record<string, unknown>) => {
        seen.push({ agreementId, body });
        return { ok: true, acceptance: { state: "accepted" } };
      },
    });
    try {
      const id = `0x${"ab".repeat(32)}`;
      const response = await fetch(`${url}/api/demo/agreements/${id}/acceptance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "accept", signer: ADDRESSES.payee }),
      });
      expect(response.status).toBe(200);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.agreementId).toBe(id);
      expect(seen[0]?.body.signer).toBe(ADDRESSES.payee);

      const malformed = await fetch(`${url}/api/demo/agreements/not-an-id/acceptance`, { method: "POST", body: "{}" });
      expect(malformed.status).toBe(400);
      // The malformed id never reached the handler.
      expect(seen).toHaveLength(1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("reports 503 when the service has no demo keys", async () => {
    const { server, base: url } = await listen(base);
    try {
      const response = await fetch(`${url}/api/demo/run`, { method: "POST", body: "{}" });
      expect(response.status).toBe(503);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("does not exempt any other mutation from the token", async () => {
    const { server, base: url } = await listen(base);
    try {
      const response = await fetch(`${url}/api/agreements/draft`, { method: "POST", body: "{}" });
      expect(response.status).toBe(401);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

/**
 * The eval read a mainnet blob behind an artifact labelled `sealed: true` and got 51 bytes of plaintext.
 * `sealed` is a claim about the bytes, so these cases assert on the bytes the writer was handed and on
 * what the record then says about them — not on the request that asked for sealing.
 */
describe("what the pack says about sealing", () => {
  interface Stored {
    artifact: string;
    askedSealed: boolean;
    bytes: Uint8Array;
  }

  const encoder = new TextEncoder();

  /** A runner whose writer is the one under test: `storeDocument` is a dependency, not an option. */
  const sealingRunner = (storeDocument?: NonNullable<Parameters<typeof createDemoRunner>[0]["storeDocument"]>) => {
    const { chain } = fakeChain();
    return createDemoRunner({
      chain,
      adjudicate: async () => verdict("release_partial", 7_500) as never,
      keys: KEYS,
      explorer: "https://explorer.testnet.arc.io",
      now: () => 1_800_000_000_000,
      ...(storeDocument ? { storeDocument } : {}),
    });
  };

  const writer = (
    reply: (call: Stored) => { sealed: boolean; sealReason?: string | null; storedBytes: number },
  ): { storeDocument: NonNullable<Parameters<typeof createDemoRunner>[0]["storeDocument"]>; calls: Stored[] } => {
    const calls: Stored[] = [];
    return {
      calls,
      storeDocument: async ({ artifact, bytes, sealed }) => {
        const answer = reply({ artifact, askedSealed: sealed, bytes });
        // What the writer actually put in Walrus: a sealed write stores a ciphertext, not the input.
        const stored = answer.sealed ? new Uint8Array(answer.storedBytes).fill(7) : bytes;
        calls.push({ artifact, askedSealed: sealed, bytes: stored });
        return {
          blobId: `blob-${artifact}`,
          via: "walrus-mainnet",
          storage: "walrus-mainnet",
          readUrl: `https://aggregator.walrus-mainnet.walrus.space/v1/blobs/blob-${artifact}`,
          sealReason: null,
          ...answer,
        };
      },
    };
  };

  const evidenceOf = (result: Awaited<ReturnType<ReturnType<typeof sealingRunner>["run"]>>) =>
    result.pack.artifacts.find((artifact) => artifact.name === "evidence");

  it("reports the evidence as unsealed when the writer stored the plaintext", async () => {
    const { storeDocument, calls } = writer((call) => ({
      sealed: false,
      sealReason: "this run has no Seal policy object, so the artifact is stored as plaintext",
      storedBytes: call.bytes.length,
    }));
    const r = sealingRunner(storeDocument);

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const evidence = evidenceOf(result);
    const written = calls.find((call) => call.artifact === "evidence");

    // The bytes that were stored are the evidence itself, byte for byte.
    expect(written?.askedSealed).toBe(true);
    expect(Buffer.from(written?.bytes ?? []).toString("utf8")).toBe(EVIDENCE);
    // And the record says so, while keeping the requirement visible.
    expect(evidence?.status).toBe("stored");
    expect(evidence?.sealed).toBe(false);
    expect(evidence?.sealRequired).toBe(true);
    expect(evidence?.sealReason).toMatch(/stored as plaintext/);
  });

  it("reports an artifact as sealed only when the stored bytes are not the plaintext", async () => {
    const { storeDocument, calls } = writer(() => ({
      sealed: true,
      storedBytes: encoder.encode(EVIDENCE).length + 480,
    }));
    const r = sealingRunner(storeDocument);

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const evidence = evidenceOf(result);
    const written = calls.find((call) => call.artifact === "evidence");

    expect(evidence?.sealed).toBe(true);
    expect(evidence?.sealReason).toBeNull();
    // The check the eval made: the bytes stored are not the plaintext, and their length says so.
    expect(written?.bytes.length).toBeGreaterThan(encoder.encode(EVIDENCE).length);
    expect(Buffer.from(written?.bytes ?? []).toString("utf8")).not.toBe(EVIDENCE);
  });

  it("downgrades a seal claim whose stored bytes are the same size as the plaintext", async () => {
    const { storeDocument } = writer((call) => ({ sealed: true, storedBytes: call.bytes.length }));
    const r = sealingRunner(storeDocument);

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const evidence = evidenceOf(result);

    expect(evidence?.sealed).toBe(false);
    expect(evidence?.sealReason).toMatch(/same byte count as the plaintext/);
  });

  it("never reports an artifact as sealed when nothing was written", async () => {
    const r = sealingRunner();
    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const evidence = evidenceOf(result);

    expect(evidence?.status).toBe("pending");
    expect(evidence?.sealed).toBe(false);
    expect(evidence?.sealRequired).toBe(true);
    expect(evidence?.sealReason).toBeTruthy();
  });

  it("does not report a storage outage in `pending` when every artifact was stored", async () => {
    const { storeDocument } = writer((call) => ({ sealed: false, storedBytes: call.bytes.length }));
    const r = sealingRunner(storeDocument);

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    expect(result.pack.artifacts.every((artifact) => artifact.status === "stored")).toBe(true);
    expect(result.pending.filter((entry) => entry.step === "store")).toEqual([]);
  });

  it("reports the artifact's own reason in `pending` when the storage leg failed", async () => {
    const r = createDemoRunner({
      chain: fakeChain().chain,
      adjudicate: async () => verdict("release_partial", 7_500) as never,
      keys: KEYS,
      explorer: "https://explorer.testnet.arc.io",
      now: () => 1_800_000_000_000,
      storeDocument: async () => {
        throw new Error("walrus write failed after 1 attempt(s): no slivers");
      },
    });

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const store = result.pending.filter((entry) => entry.step === "store");
    expect(store.length).toBeGreaterThan(0);
    expect(store[0]?.reason).toMatch(/no slivers/);
    expect(result.pending.some((entry) => /testnet writes are unavailable/.test(entry.reason))).toBe(false);
  });

  it("keeps the pack hash and every artifact when the run resumes after the payee signs", async () => {
    const { storeDocument } = writer((call) => ({ sealed: false, storedBytes: call.bytes.length }));
    const r = sealingRunner(storeDocument);

    const waiting = await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }, { ip: "1.2.3.4" });
    expect(waiting.pack.packHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(waiting.pack.committed).toBe(true);

    // What the page does after a reload: complete from the recorded run, not from one artifact.
    const done = await r.complete(waiting);

    expect(done.pack.packHash).toBe(waiting.pack.packHash);
    expect(done.pack.packHash).not.toBe(`0x${"0".repeat(64)}`);
    expect(done.pack.commitTx).toBe(waiting.pack.commitTx);
    const blobs = Object.fromEntries(done.pack.artifacts.map((artifact) => [artifact.name, artifact.blobId]));
    expect(blobs.clause).toBe(waiting.pack.artifacts.find((artifact) => artifact.name === "clause")?.blobId);
    expect(blobs.policy).toBe(waiting.pack.artifacts.find((artifact) => artifact.name === "policy")?.blobId);
    expect(blobs.evidence).toBe("blob-evidence");
    expect(done.pack.artifacts.every((artifact) => artifact.status === "stored")).toBe(true);
    // The countersignature survives the same round trip, with the transaction that carried it.
    expect(done.acceptance.state).toBe("accepted");
    expect(done.acceptance.txHash).toBeTruthy();
  });

  it("says the pack hash is unknown rather than zero when the record does not carry it", async () => {
    const { storeDocument } = writer((call) => ({ sealed: false, storedBytes: call.bytes.length }));
    const r = sealingRunner(storeDocument);

    const waiting = await r.run({ clause: CLAUSE, evidence: EVIDENCE, awaitSignature: true }, { ip: "1.2.3.4" });
    const trimmed = { ...waiting, pack: undefined } as unknown as typeof waiting;
    const done = await r.complete(trimmed);

    expect(done.pack.packHash).toBeNull();
    expect(done.pack.reason).toMatch(/DocumentPackCommitted/);
    expect(done.pack.artifacts.length).toBeGreaterThan(0);
  });

  it("keeps the statement in the store step in step with the artifact", async () => {
    const { storeDocument } = writer((call) => ({ sealed: false, storedBytes: call.bytes.length }));
    const r = sealingRunner(storeDocument);

    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });
    const store = result.steps.find((step) => step.step === "store");
    expect((store?.data as { sealed?: boolean } | undefined)?.sealed).toBe(false);
  });
});
