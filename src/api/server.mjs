// HTTP API for the frontend. Node's http, no framework.
import { createServer } from "node:http";
import { bus, data, getAgreement, putAgreement, summary } from "../store.mjs";
import { ROUTES } from "./docs.mjs";

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
};

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function match(pattern, path) {
  const p = pattern.split("/");
  const s = path.split("/");
  if (p.length !== s.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return params;
}

export function createApi({ handlers, subscriber }) {
  const table = [
    ["GET", "/health", () => 200, "liveness + subscriber cursors, lag and error count"],
    ...ROUTES,
    ["GET", "/api/docs", null, "this route table"],
  ];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" });
      return res.end();
    }
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, mode: process.env.MODE ?? "arc", chainId: 5042002, registry: handlers.arc.contract, subscriber: subscriber?.health() ?? null });
      }
      if (req.method === "GET" && url.pathname === "/api/docs") {
        return json(res, 200, {
          chain: { chainId: 5042002, rpc: "https://rpc.testnet.arc.io", registry: handlers.arc.contract, domain: { name: "ArcMilestoneRegistry", version: "1", chainId: 5042002, verifyingContract: handlers.arc.contract } },
          routes: table.filter((r) => r[1] !== "/api/docs").map(([method, path, , description]) => ({ method, path, description })),
        });
      }
      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "access-control-allow-origin": "*" });
        res.write(`event: hello\ndata: ${JSON.stringify({ cursors: data().cursors })}\n\n`);
        const onReceipt = (r) => res.write(`event: receipt\ndata: ${JSON.stringify(r)}\n\n`);
        const onAgreement = (a) => res.write(`event: agreement\ndata: ${JSON.stringify(a)}\n\n`);
        const onSui = (s) => res.write(`event: sui\ndata: ${JSON.stringify(s)}\n\n`);
        bus.on("receipt", onReceipt);
        bus.on("agreement", onAgreement);
        bus.on("sui", onSui);
        req.on("close", () => { bus.off("receipt", onReceipt); bus.off("agreement", onAgreement); bus.off("sui", onSui); });
        return;
      }

      for (const [method, path, fn] of [
        ["GET", "/api/agreements", () => ({ agreements: Object.keys(data().agreements).map((id) => summary(getAgreement(id))) })],
        ["POST", "/api/agreements", handlers.createAgreement],
        ["GET", "/api/agreements/:id", (p) => summary(getAgreement(p.id))],
        ["POST", "/api/agreements/:id/milestones/:m/open", handlers.openMilestone],
        ["POST", "/api/agreements/:id/milestones/:m/evidence", handlers.submitEvidence],
        ["POST", "/api/agreements/:id/milestones/:m/simulate", handlers.simulateVerification],
        ["POST", "/api/agreements/:id/milestones/:m/verify", handlers.verifyMilestone],
        ["POST", "/api/agreements/:id/withdraw", handlers.withdraw],
        ["GET", "/api/receipts", () => ({ count: data().events.length, chainHead: data().events.at(-1)?.eventId ?? null, events: data().events })],
        ["GET", "/api/receipts/:eventId", (p) => {
          const e = data().events.find((x) => x.eventId === p.eventId);
          if (!e) throw Object.assign(new Error("receipt not found"), { status: 404 });
          return e;
        }],
      ]) {
        const params = match(path, url.pathname);
        if (params && req.method === method) {
          const body = method === "POST" ? await readJson(req) : {};
          const result = await fn(params, body);
          return json(res, 200, result);
        }
      }
      json(res, 404, { error: "not found", path: url.pathname });
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message });
    }
  });

  return { server, table };
}
