import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ARC_CHAIN, eip712Domain } from "@mainspring/shared";
import type { Subscriber } from "../events/subscriber.ts";
import { bus } from "../store/index.ts";
import { ROUTES } from "./docs.ts";

export interface ApiHandlers {
  registry: `0x${string}`;
  createAgreement(body: Record<string, unknown>): Promise<unknown>;
  openMilestone(params: { id: string; m: string }): Promise<unknown>;
  submitEvidence(params: { id: string; m: string }, body: Record<string, unknown>): Promise<unknown>;
  simulateVerification(params: { id: string; m: string }): Promise<unknown>;
  verifyMilestone(params: { id: string; m: string }): Promise<unknown>;
  signAgreement(params: { id: string }, body: Record<string, unknown>): Promise<unknown>;
  decideMilestone(params: { id: string }, body: Record<string, unknown>): Promise<unknown>;
  walrusClock(): Promise<unknown>;
  withdraw(params: { id: string }): Promise<unknown>;
  listAgreements(): unknown;
  getAgreement(id: string): unknown;
  receipts(): unknown;
  getReceipt(eventId: string): unknown;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

function send(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json", ...CORS });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/");
  const s = path.split("/");
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const part = p[i] as string;
    const actual = s[i] as string;
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(actual);
    else if (part !== actual) return null;
  }
  return params;
}

export function createApi(handlers: ApiHandlers, subscriber: Subscriber | null, port: number) {
  const routes: Array<{
    method: "GET" | "POST";
    path: string;
    handler: (params: Record<string, string>, body: Record<string, unknown>) => Promise<unknown> | unknown;
  }> = [
    { method: "GET", path: "/api/agreements", handler: () => handlers.listAgreements() },
    { method: "POST", path: "/api/agreements", handler: (_p, body) => handlers.createAgreement(body) },
    { method: "GET", path: "/api/agreements/:id", handler: (p) => handlers.getAgreement(p.id as string) },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/open",
      handler: (p) => handlers.openMilestone({ id: p.id as string, m: p.m as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/evidence",
      handler: (p, body) => handlers.submitEvidence({ id: p.id as string, m: p.m as string }, body),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/simulate",
      handler: (p) => handlers.simulateVerification({ id: p.id as string, m: p.m as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/verify",
      handler: (p) => handlers.verifyMilestone({ id: p.id as string, m: p.m as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/sign",
      handler: (p, body) => handlers.signAgreement({ id: p.id as string }, body),
    },
    {
      method: "POST",
      path: "/api/milestones/:id/decision",
      handler: (p, body) => handlers.decideMilestone({ id: p.id as string }, body),
    },
    { method: "GET", path: "/api/walrus/clock", handler: () => handlers.walrusClock() },
    { method: "POST", path: "/api/agreements/:id/withdraw", handler: (p) => handlers.withdraw({ id: p.id as string }) },
    { method: "GET", path: "/api/receipts", handler: () => handlers.receipts() },
    { method: "GET", path: "/api/receipts/:eventId", handler: (p) => handlers.getReceipt(p.eventId as string) },
  ];

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      try {
        if (req.method === "OPTIONS") {
          res.writeHead(204, CORS);
          res.end();
          return;
        }
        if (req.method === "GET" && url.pathname === "/health") {
          send(res, 200, {
            ok: true,
            chainId: ARC_CHAIN.id,
            registry: handlers.registry,
            subscriber: subscriber?.health() ?? null,
          });
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/docs") {
          send(res, 200, {
            chain: {
              chainId: ARC_CHAIN.id,
              rpc: ARC_CHAIN.rpc,
              usdc: ARC_CHAIN.usdc,
              registry: handlers.registry,
              domain: eip712Domain(handlers.registry),
            },
            routes: ROUTES,
          });
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/events") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
            ...CORS,
          });
          res.write("event: hello\ndata: {}\n\n");
          const onReceipt = (payload: unknown) => res.write(`event: receipt\ndata: ${JSON.stringify(payload)}\n\n`);
          const onAgreement = (payload: unknown) => res.write(`event: agreement\ndata: ${JSON.stringify(payload)}\n\n`);
          const onSui = (payload: unknown) => res.write(`event: sui\ndata: ${JSON.stringify(payload)}\n\n`);
          bus.on("receipt", onReceipt);
          bus.on("agreement", onAgreement);
          bus.on("sui", onSui);
          req.on("close", () => {
            bus.off("receipt", onReceipt);
            bus.off("agreement", onAgreement);
            bus.off("sui", onSui);
          });
          return;
        }
        for (const route of routes) {
          if (route.method !== req.method) continue;
          const params = match(route.path, url.pathname);
          if (!params) continue;
          const body = req.method === "POST" ? await readJson(req) : {};
          send(res, 200, await route.handler(params, body));
          return;
        }
        send(res, 404, { error: "not found", path: url.pathname });
      } catch (error) {
        const err = error as Error & { status?: number };
        send(res, err.status ?? 500, { error: err.message });
      }
    })();
  });

  return { server, port };
}
