/**
 * `/health` must say what an operator needs before a judge finds it: the writer's SUI and WAL, a warning
 * when either is low, and a typed 503 when a draft cannot be funded. These drive the HTTP surface rather
 * than the helpers, because the failure they prevent was a 500 with a raw SDK string in it.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiHandlers, createApi, walletReport } from "../src/api/server.js";
import { InsufficientSuiGasError } from "../src/sui/gas.js";

const WALLET = {
  address: "0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c",
  checkedAt: "2026-12-11T01:00:00.000Z",
  sui: { mist: "1768133945", sui: "1.768133945" },
  wal: { units: "2522866905", wal: "2.522866905" },
  draftGasBudgetMist: "20000000",
  warnings: [],
  cached: false,
};

const baseHandlers = (overrides: Partial<ApiHandlers> = {}): ApiHandlers =>
  ({
    registry: "0x000000000000000000000000000000000000dEaD",
    draftAgreement: async () => ({ ok: true }),
    createAgreement: async () => ({ ok: true }),
    uploadEvidence: async () => ({ ok: true }),
    submitEvidence: async () => ({ ok: true }),
    commitEvidence: async () => ({ ok: true }),
    evaluate: async () => ({ ok: true }),
    compilePolicy: async () => ({ ok: true }),
    walrusClock: async () => ({ epoch: 1 }),
    demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
    listAgreements: () => ({ agreements: [] }),
    getAgreement: () => ({ ok: true }),
    events: async () => ({ events: [] }),
    receipts: () => ({ count: 0 }),
    getReceipt: () => ({ ok: true }),
    ...overrides,
  }) as ApiHandlers;

const open = async (handlers: ApiHandlers) => {
  const { server } = createApi(handlers, null, 0, {});
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

const running: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
});

describe("/health reports the writer's funding", () => {
  it("serves SUI and WAL", async () => {
    const h = await open(baseHandlers({ wallet: async () => WALLET }));
    running.push(h.server);
    const body = (await (await fetch(`${h.url}/health`)).json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.wallet).toMatchObject({
      address: WALLET.address,
      sui: { sui: "1.768133945" },
      wal: { wal: "2.522866905" },
      draftGasBudgetMist: "20000000",
      warnings: [],
    });
  });

  it("passes a low-balance warning through", async () => {
    const h = await open(
      baseHandlers({
        wallet: async () => ({
          ...WALLET,
          sui: { mist: "1000000", sui: "0.001" },
          warnings: [{ code: "SUI_LOW", message: "writer holds 0.001 SUI" }],
        }),
      }),
    );
    running.push(h.server);
    const body = (await (await fetch(`${h.url}/health`)).json()) as {
      wallet: { warnings: Array<{ code: string }> };
    };
    expect(body.wallet.warnings).toEqual([{ code: "SUI_LOW", message: "writer holds 0.001 SUI" }]);
  });

  it("stays 200 when the balance read throws, and says the funding state is unknown", async () => {
    const h = await open(
      baseHandlers({
        wallet: async () => {
          throw new Error("transport closed");
        },
      }),
    );
    running.push(h.server);
    const response = await fetch(`${h.url}/health`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; wallet: { warning: unknown; warnings: unknown[] } };
    expect(body.ok).toBe(true);
    expect(body.wallet.warnings).toEqual([
      { code: "BALANCES_UNAVAILABLE", message: "cannot read the Sui balances: transport closed" },
    ]);
  });

  it("reports null rather than guessing when no handler is wired", async () => {
    expect(await walletReport(baseHandlers())).toBeNull();
  });
});

describe("a gas shortfall reaches the client as a typed 503", () => {
  it("carries the code, address and shortfall instead of a raw SDK string", async () => {
    const shortfall = new InsufficientSuiGasError({
      address: WALLET.address,
      balanceMist: 11_000_000n,
      budgetMist: 20_000_000n,
    });
    const h = await open(
      baseHandlers({
        draftAgreement: async () => {
          throw shortfall;
        },
      }),
    );
    running.push(h.server);
    const response = await fetch(`${h.url}/api/agreements/draft`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "a stranger's first draft" }),
    });
    expect(response.status).toBe(503);
    const body = (await response.json()) as Record<string, string>;
    expect(body).toMatchObject({
      code: "SUI_GAS_SHORTFALL",
      address: WALLET.address,
      balanceMist: "11000000",
      requiredMist: "20000000",
      shortfallMist: "9000000",
    });
    expect(body.error).toContain(WALLET.address);
  });
});
