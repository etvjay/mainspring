import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AGREEMENT_TERMS_TYPEHASH,
  AGREEMENT_TERMS_TYPE_STRING,
  ARC_CHAIN,
  ATTESTATION_TYPEHASH,
  ATTESTATION_TYPE_STRING,
  DOMAIN_TYPEHASH,
  DOMAIN_TYPE_STRING,
  eip712Domain,
} from "@mainspring/shared";
import type { Subscriber } from "../events/subscriber.ts";
import { bus } from "../store/index.ts";
import { ROUTES } from "./docs.ts";

export type Role = "party" | "verifier";

/** One token per authority. `admin` grants both and is for local development only. */
export interface ApiTokens {
  party?: string | null;
  verifier?: string | null;
  admin?: string | null;
}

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
  demoActors(): { payer: string; payee: string; verifier: string; walrusWriter: string; registry: string };
  withdraw(params: { id: string }): Promise<unknown>;
  listAgreements(): unknown;
  getAgreement(id: string): unknown;
  receipts(): unknown;
  getReceipt(eventId: string): unknown;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type,x-api-token",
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

export function createApi(
  handlers: ApiHandlers,
  subscriber: Subscriber | null,
  port: number,
  options: { apiTokens?: ApiTokens } = {},
) {
  const apiTokens = options.apiTokens ?? {};
  /** Which authority a request carries: derived from which configured token it presented. */
  const rolesFor = (presented: string | string[] | undefined): Set<Role> => {
    const token = Array.isArray(presented) ? presented[0] : presented;
    const roles = new Set<Role>();
    if (!token) return roles;
    if (apiTokens.admin && token === apiTokens.admin) return new Set<Role>(["party", "verifier"]);
    if (apiTokens.party && token === apiTokens.party) roles.add("party");
    if (apiTokens.verifier && token === apiTokens.verifier) roles.add("verifier");
    return roles;
  };
  const configured = Boolean(apiTokens.admin || apiTokens.party || apiTokens.verifier);

  const routes: Array<{
    method: "GET" | "POST";
    path: string;
    /** Authority the route needs. Reads are unguarded. */
    role?: Role;
    handler: (params: Record<string, string>, body: Record<string, unknown>) => Promise<unknown> | unknown;
  }> = [
    { method: "GET", path: "/api/agreements", handler: () => handlers.listAgreements() },
    { method: "POST", path: "/api/agreements", role: "party", handler: (_p, body) => handlers.createAgreement(body) },
    { method: "GET", path: "/api/agreements/:id", handler: (p) => handlers.getAgreement(p.id as string) },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/open",
      role: "party",
      handler: (p) => handlers.openMilestone({ id: p.id as string, m: p.m as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/evidence",
      role: "party",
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
      role: "verifier",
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
      role: "verifier",
      handler: (p, body) => handlers.decideMilestone({ id: p.id as string }, body),
    },
    { method: "GET", path: "/api/walrus/clock", handler: () => handlers.walrusClock() },
    {
      method: "POST",
      path: "/api/agreements/:id/withdraw",
      role: "party",
      handler: (p) => handlers.withdraw({ id: p.id as string }),
    },
    { method: "GET", path: "/api/receipts", handler: () => handlers.receipts() },
    { method: "GET", path: "/api/receipts/:eventId", handler: (p) => handlers.getReceipt(p.eventId as string) },
  ];

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const startedAt = Date.now();
      res.on("finish", () => {
        // One line per request: without this, "who signed that attestation?" is unanswerable.
        console.log(
          JSON.stringify({
            at: new Date().toISOString(),
            method: req.method,
            path: url.pathname,
            status: res.statusCode,
            ms: Date.now() - startedAt,
            mutation: req.method !== "GET",
            caller: req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? null,
          }),
        );
      });
      try {
        if (req.method === "OPTIONS") {
          res.writeHead(204, CORS);
          res.end();
          return;
        }
        // Every mutating route signs with a server-held key. Reads stay open. A party token can
        // register, evidence and withdraw but never attest; only the verifier token can attest.
        if (req.method !== "GET" && configured) {
          const granted = rolesFor(req.headers["x-api-token"]);
          if (granted.size === 0) {
            send(res, 401, { error: "missing or invalid x-api-token" });
            return;
          }
          req.headers["x-granted-roles"] = [...granted].join(",");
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
            // The exact preimages the contract hashes. A console that reconstructs these strings
            // by hand will get a different typehash and every attestation will revert.
            eip712: {
              domain: eip712Domain(handlers.registry),
              typeStrings: {
                EventAttestation: { typeString: ATTESTATION_TYPE_STRING, typehash: ATTESTATION_TYPEHASH },
                AgreementTerms: { typeString: AGREEMENT_TERMS_TYPE_STRING, typehash: AGREEMENT_TERMS_TYPEHASH },
                EIP712Domain: { typeString: DOMAIN_TYPE_STRING, typehash: DOMAIN_TYPEHASH },
              },
              fieldOrder: {
                EventAttestation: [
                  "eventId:bytes32",
                  "agreementId:bytes32",
                  "milestoneId:uint32",
                  "action:uint8",
                  "evidenceHash:bytes32",
                  "policyHash:bytes32",
                  "policyVersion:uint32",
                  "actionSequence:uint64",
                  "deadline:uint64",
                ],
                AgreementTerms: [
                  "title:string",
                  "agreementId:bytes32",
                  "payer:address",
                  "payee:address",
                  "verifier:address",
                  "policyHash:bytes32",
                  "policyVersion:uint32",
                  "stageCount:uint32",
                  "amountsHash:bytes32",
                  "agreementEnd:uint64",
                ],
              },
              digestConstruction: "keccak256(0x1901 ‖ domainSeparator ‖ structHash)",
            },
            // Public addresses of the disposable testnet actors, so the console can label roles.
            demo: handlers.demoActors(),
            // Mutations sign with server-held keys, so they need the demo token; reads are open.
            auth: {
              mutations: configured
                ? "x-api-token required; party token for register/evidence/withdraw, verifier token for verify/decision"
                : "open (no API_TOKEN* set)",
            },
            routes: ROUTES,
          });
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/events") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            connection: "keep-alive",
            // Stops nginx-style proxies from buffering the stream behind the preview URL.
            "x-accel-buffering": "no",
            ...CORS,
          });
          req.socket.setTimeout(0);
          req.socket.setNoDelay(true);
          res.socket?.setNoDelay(true);
          res.write("event: hello\ndata: {}\n\n");
          // A comment line every 15 s keeps idle proxies and browsers from dropping the stream.
          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
          const onReceipt = (payload: unknown) => res.write(`event: receipt\ndata: ${JSON.stringify(payload)}\n\n`);
          const onAgreement = (payload: unknown) => res.write(`event: agreement\ndata: ${JSON.stringify(payload)}\n\n`);
          const onSui = (payload: unknown) => res.write(`event: sui\ndata: ${JSON.stringify(payload)}\n\n`);
          bus.on("receipt", onReceipt);
          bus.on("agreement", onAgreement);
          bus.on("sui", onSui);
          req.on("close", () => {
            clearInterval(keepAlive);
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
          if (route.role && configured) {
            const granted = rolesFor(req.headers["x-api-token"]);
            if (!granted.has(route.role)) {
              send(res, 403, {
                error: `this route needs the ${route.role} token`,
                role: route.role,
              });
              return;
            }
          }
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
