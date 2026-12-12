/**
 * The replay routes: a page can reload its own run, and nothing else.
 *
 * Refusals matter more than the happy path here. A 404 that says "not in the ledger" is honest; a
 * 200 with an empty object would make an agreement view look settled when nothing was read.
 */
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";

const REGISTRY = "0x00000000000000000000000000000000000000aa" as const;
const AGREEMENT = `0x${"ab".repeat(32)}`;
const RUN_ID = "demo_0123456789ab";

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

const run = { ok: true, runId: RUN_ID, agreementId: AGREEMENT, steps: [] };

describe("GET /api/demo/runs/:runId", () => {
  it("returns the recorded run", async () => {
    const { server, base: url } = await listen({
      ...base,
      getDemoRun: (id: string) => (id === RUN_ID ? run : null),
      getDemoRunByAgreement: () => null,
    });
    try {
      const response = await fetch(`${url}/api/demo/runs/${RUN_ID}`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.runId).toBe(RUN_ID);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses a malformed id with 400 and an unknown id with 404", async () => {
    const { server, base: url } = await listen({ ...base, getDemoRun: () => null, getDemoRunByAgreement: () => null });
    try {
      const malformed = await fetch(`${url}/api/demo/runs/not-a-run`);
      expect(malformed.status).toBe(400);
      expect(((await malformed.json()) as { error: string }).error).toContain("demo_");

      const unknown = await fetch(`${url}/api/demo/runs/demo_ffffffffffff`);
      expect(unknown.status).toBe(404);
      expect(((await unknown.json()) as { error: string }).error).toContain("24 hours");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("says 503 when the service keeps no ledger", async () => {
    const { server, base: url } = await listen(base);
    try {
      const response = await fetch(`${url}/api/demo/runs/${RUN_ID}`);
      expect(response.status).toBe(503);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("GET /api/demo/agreements/:agreementId", () => {
  it("returns the recorded run for that agreement", async () => {
    const { server, base: url } = await listen({
      ...base,
      getDemoRun: () => null,
      getDemoRunByAgreement: (id: string) => (id.toLowerCase() === AGREEMENT ? run : null),
    });
    try {
      const response = await fetch(`${url}/api/demo/agreements/${AGREEMENT}`);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { agreementId: string }).agreementId).toBe(AGREEMENT);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses an address-shaped id and an unknown agreement", async () => {
    const { server, base: url } = await listen({ ...base, getDemoRun: () => null, getDemoRunByAgreement: () => null });
    try {
      const wrongShape = await fetch(`${url}/api/demo/agreements/0x1234`);
      expect(wrongShape.status).toBe(400);

      const unknown = await fetch(`${url}/api/demo/agreements/${`0x${"cd".repeat(32)}`}`);
      expect(unknown.status).toBe(404);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
