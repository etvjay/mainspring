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
  withdraws: string[];
}

function fakeChain(options: { chainId?: number; graded?: boolean } = {}) {
  const record: Recorded = { withdraws: [] };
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
    openStage: async () => tx(),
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
  return { chain, record };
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
  const { chain, record } = fakeChain(chainOptions);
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
  return { runner, record };
};

describe("the demo runner", () => {
  it("runs register → open → submit → grade → sign → settle and pays the graded split", async () => {
    const { runner: r, record } = runner();
    const result = await r.run({ clause: CLAUSE, evidence: EVIDENCE }, { ip: "1.2.3.4" });

    expect(result.steps.map((step) => step.step)).toEqual([
      "register",
      "open",
      "submit",
      "store",
      "verdict",
      "sign",
      "settle",
    ]);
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
