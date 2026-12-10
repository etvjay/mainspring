/**
 * Proves the authority split: a party token can register and evidence but never attest, and an
 * unauthenticated caller can do neither. Negative tests, because the failure mode is silent signing.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { SpendLimitError, assertEscrowAllowed, assertWithdrawAllowed } from "../src/guards.js";

const PARTY = "party-token-aaaa";
const VERIFIER = "verifier-token-bbbb";
const DEMO = "demo-token-cccc";
const PUBLIC = "public-token-dddd";
const SANDBOX = `0x${"7c".repeat(32)}`;

let base: string;
let server: ReturnType<typeof createServer>;
const calls: string[] = [];

const handlers = {
  registry: "0x000000000000000000000000000000000000dEaD" as const,
  createAgreement: async () => {
    calls.push("createAgreement");
    return { ok: true };
  },
  draftAgreement: async () => {
    calls.push("draftAgreement");
    return { ok: true };
  },
  uploadEvidence: async () => {
    calls.push("uploadEvidence");
    return { ok: true };
  },
  commitEvidence: async () => {
    calls.push("commitEvidence");
    return { ok: true };
  },
  submitEvidence: async () => {
    calls.push("submitEvidence");
    return { ok: true };
  },
  evaluate: async () => {
    calls.push("evaluate");
    return { ok: true };
  },
  compilePolicy: async (body: Record<string, unknown>) => {
    calls.push("compilePolicy");
    return { status: "compiled", agreement: body.agreement };
  },
  walrusClock: async () => ({ epoch: 1 }),
  demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
  listAgreements: () => ({ agreements: [] }),
  getAgreement: () => ({ ok: true }),
  receipts: () => ({ count: 0 }),
  getReceipt: () => ({ ok: true }),
};

beforeAll(async () => {
  const api = createApi(handlers as never, null, 0, {
    apiTokens: {
      party: PARTY,
      verifier: VERIFIER,
      demo: DEMO,
      demoAgreementId: SANDBOX,
      demoRateLimit: 100,
      public: PUBLIC,
      publicRateLimit: 100,
    },
  });
  server = api.server.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const post = (path: string, token?: string, body: unknown = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "x-api-token": token } : {}) },
    body: JSON.stringify(body),
  });

describe("token scoping", () => {
  it("rejects an unauthenticated mutation", async () => {
    const res = await post("/api/agreements", undefined, { title: "x" });
    expect(res.status).toBe(401);
  });

  it("lets a party token register escrow", async () => {
    const res = await post("/api/agreements", PARTY, { title: "x" });
    expect(res.status).toBe(200);
  });

  it("refuses a party token asking for the verifier's evaluation", async () => {
    calls.length = 0;
    const res = await post("/api/agreements/0x01/milestones/0/evaluate", PARTY);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ role: "verifier" });
    expect(calls).not.toContain("evaluate");
  });

  it("refuses a verifier token drafting or uploading evidence", async () => {
    expect((await post("/api/agreements", VERIFIER, { title: "x" })).status).toBe(403);
    expect((await post("/api/agreements/0x01/milestones/0/evidence", VERIFIER, {})).status).toBe(403);
  });

  it("lets the verifier token evaluate", async () => {
    calls.length = 0;
    const res = await post("/api/agreements/0x01/milestones/0/evaluate", VERIFIER);
    expect(res.status).toBe(200);
    expect(calls).toContain("evaluate");
  });

  it("has no route that signs on the caller's behalf", async () => {
    // The service holds no Arc key, so every signing route must be gone, not merely token-gated.
    for (const path of [
      "/api/agreements/0x01/milestones/0/verify",
      "/api/agreements/0x01/milestones/0/simulate",
      "/api/agreements/0x01/milestones/0/open",
      "/api/agreements/0x01/withdraw",
      "/api/milestones/0x01/decision",
      "/api/agreements/0x01/sign",
    ]) {
      const status = (await post(path, VERIFIER, {})).status;
      expect(status, path).toBe(404);
    }
  });

  it("keeps reads open", async () => {
    expect((await fetch(`${base}/api/receipts`)).status).toBe(200);
  });

  it("scopes the public demo token to one agreement and the evidence routes", async () => {
    // Evidence upload for the whitelisted sandbox agreement is the whole of its authority.
    expect((await post("/api/evidence/upload", DEMO, { agreementId: SANDBOX, milestoneId: 0 })).status).toBe(200);
    expect((await post("/api/evidence/upload", DEMO, { agreementId: `0x${"11".repeat(32)}` })).status).toBe(403);
    // Everything that could move value or mint a verdict is out of reach.
    expect((await post("/api/agreements/draft", DEMO, { title: "x" })).status).toBe(403);
    expect((await post(`/api/agreements/${SANDBOX}/milestones/0/evaluate`, DEMO)).status).toBe(403);
    expect(
      (await post(`/api/milestones/${SANDBOX}:0/commit`, DEMO, { txHash: `0x${"00".repeat(32)}` })).status,
    ).not.toBe(403);
  });

  it("lets the public token draft but never reach a money or verdict route", async () => {
    expect((await post("/api/agreements/draft", PUBLIC, { title: "x", amounts: ["1"] })).status).toBe(200);
    expect((await post("/api/agreements", PUBLIC, { title: "x", amounts: ["1"] })).status).toBe(200);
    expect((await post(`/api/agreements/${SANDBOX}/milestones/0/evaluate`, PUBLIC)).status).toBe(403);
    expect((await post("/api/evidence/upload", PUBLIC, { agreementId: SANDBOX, milestoneId: 0 })).status).toBe(403);
    expect((await post(`/api/milestones/${SANDBOX}:0/commit`, PUBLIC, { txHash: `0x${"00".repeat(32)}` })).status).toBe(
      403,
    );
  });

  it("lets a party token compile prose but keeps the compiler off the verifier-only path", async () => {
    calls.length = 0;
    const res = await post("/api/policies/compile", PARTY, { agreement: "Ship it." });
    expect(res.status).toBe(200);
    expect(calls).toContain("compilePolicy");
    // Compiling is drafting. It must never be reachable only through the verifier's authority,
    // because the verifier is a different principal from the parties who would sign the rubric.
    expect((await post("/api/policies/compile", VERIFIER, { agreement: "Ship it." })).status).toBe(403);
    expect((await post("/api/policies/compile", undefined, { agreement: "Ship it." })).status).toBe(401);
  });

  it("lets the public token compile prose, because compiling is drafting", async () => {
    const res = await post("/api/policies/compile", PUBLIC, { agreement: "Ship it." });
    expect(res.status).toBe(200);
  });

  it("rate limits the public token per IP", async () => {
    const limited = createApi(handlers as never, null, 0, {
      apiTokens: { party: PARTY, verifier: VERIFIER, public: "public-limited", publicRateLimit: 1 },
    });
    const server3 = limited.server.listen(0);
    await new Promise((resolve) => server3.once("listening", resolve));
    const url = `http://127.0.0.1:${(server3.address() as AddressInfo).port}`;
    const hit = () =>
      fetch(`${url}/api/agreements/draft`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": "public-limited" },
        body: JSON.stringify({ title: "x" }),
      }).then((r) => r.status);
    expect(await hit()).toBe(200);
    expect(await hit()).toBe(429);
    await new Promise((resolve) => server3.close(resolve));
  });

  it("rate limits the demo token per IP", async () => {
    const limited = createApi(handlers as never, null, 0, {
      apiTokens: { party: PARTY, verifier: VERIFIER, demo: "demo-limited", demoAgreementId: SANDBOX, demoRateLimit: 2 },
    });
    const server2 = limited.server.listen(0);
    await new Promise((resolve) => server2.once("listening", resolve));
    const url = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;
    const hit = () =>
      fetch(`${url}/api/evidence/upload`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": "demo-limited" },
        body: JSON.stringify({ agreementId: SANDBOX, milestoneId: 0 }),
      }).then((r) => r.status);
    expect(await hit()).toBe(200);
    expect(await hit()).toBe(200);
    expect(await hit()).toBe(429);
    await new Promise((resolve) => server2.close(resolve));
  });
});

describe("spend guards", () => {
  it("refuses escrow above the per-agreement cap", () => {
    expect(() => assertEscrowAllowed({ total: 6_000_000n, payerBalance: 100_000_000n })).toThrow(SpendLimitError);
  });

  it("refuses escrow above the payer balance", () => {
    expect(() => assertEscrowAllowed({ total: 2_000_000n, payerBalance: 1_000_000n })).toThrow(
      /exceeds the payer balance/,
    );
  });

  it("allows a sane escrow", () => {
    expect(() => assertEscrowAllowed({ total: 1_000_000n, payerBalance: 2_000_000n })).not.toThrow();
  });

  it("refuses a withdrawal with nothing pending and one above the cap", () => {
    expect(() => assertWithdrawAllowed({ pending: 0n })).toThrow(/nothing to withdraw/);
    expect(() => assertWithdrawAllowed({ pending: 11_000_000n })).toThrow(/per-call cap/);
  });
});
