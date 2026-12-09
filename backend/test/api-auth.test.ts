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

let base: string;
let server: ReturnType<typeof createServer>;
const calls: string[] = [];

beforeAll(async () => {
  const handlers = {
    registry: "0x000000000000000000000000000000000000dEaD" as const,
    createAgreement: async () => {
      calls.push("createAgreement");
      return { ok: true };
    },
    openMilestone: async () => ({ ok: true }),
    submitEvidence: async () => ({ ok: true }),
    simulateVerification: async () => ({ ok: true }),
    verifyMilestone: async () => {
      calls.push("verifyMilestone");
      return { ok: true };
    },
    signAgreement: async () => ({ ok: true }),
    decideMilestone: async () => {
      calls.push("decideMilestone");
      return { ok: true };
    },
    walrusClock: async () => ({ epoch: 1 }),
    demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
    withdraw: async () => ({ ok: true }),
    listAgreements: () => ({ agreements: [] }),
    getAgreement: () => ({ ok: true }),
    receipts: () => ({ count: 0 }),
    getReceipt: () => ({ ok: true }),
  };
  const api = createApi(handlers as never, null, 0, { apiTokens: { party: PARTY, verifier: VERIFIER } });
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

  it("refuses a party token trying to attest", async () => {
    calls.length = 0;
    const res = await post("/api/agreements/0x01/milestones/0/verify", PARTY);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ role: "verifier" });
    expect(calls).not.toContain("verifyMilestone");
  });

  it("refuses a party token making a verifier decision", async () => {
    calls.length = 0;
    const res = await post("/api/milestones/0x01/decision", PARTY, { decision: "approve" });
    expect(res.status).toBe(403);
    expect(calls).not.toContain("decideMilestone");
  });

  it("refuses a verifier token trying to register or withdraw", async () => {
    expect((await post("/api/agreements", VERIFIER, { title: "x" })).status).toBe(403);
    expect((await post("/api/agreements/0x01/withdraw", VERIFIER)).status).toBe(403);
  });

  it("lets the verifier token attest", async () => {
    calls.length = 0;
    const res = await post("/api/agreements/0x01/milestones/0/verify", VERIFIER);
    expect(res.status).toBe(200);
    expect(calls).toContain("verifyMilestone");
  });

  it("keeps reads open", async () => {
    expect((await fetch(`${base}/api/receipts`)).status).toBe(200);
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
