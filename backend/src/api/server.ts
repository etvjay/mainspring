import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AGREEMENT_TERMS_TYPEHASH,
  AGREEMENT_TERMS_TYPE_STRING,
  ATTESTATION_TYPEHASH,
  ATTESTATION_TYPE_STRING,
  DOMAIN_TYPEHASH,
  DOMAIN_TYPE_STRING,
  eip712Domain,
} from "@mainspring/shared";
import { logWindowHealth } from "../chain/log-window.ts";
import { config } from "../config.ts";
import type { Subscriber } from "../events/subscriber.ts";
import type { JurorStatus } from "../juror/types.ts";
import { processGuards } from "../process-guards.ts";
import { bus } from "../store/index.ts";
import { ROUTES } from "./docs.ts";

export type Role = "party" | "verifier";

/** One token per authority. `admin` grants both and is for local development only. */
export interface ApiTokens {
  party?: string | null;
  verifier?: string | null;
  admin?: string | null;
  /** Public, disposable token for the hosted demo: one agreement, evidence routes only. */
  demo?: string | null;
  /** Public token for the hosted site: drafting only, so a stranger can start the product path. */
  public?: string | null;
  /** Requests per minute per IP for the public token. */
  publicRateLimit?: number;
  /** The single agreement the demo token may touch. */
  demoAgreementId?: string | null;
  /** Requests per minute per IP for the demo token. */
  demoRateLimit?: number;
}

/**
 * No handler here signs anything. The console holds the party keys; this service drafts policy,
 * seals and stores evidence, evaluates the rule, and indexes what the chain emits.
 */
/** What a compile request will use. Never carries the key or the base URL. */
export interface CompilerStatus {
  id: string;
  kind: "deterministic" | "model";
  model: string | null;
}

/**
 * What `/health` reports about the Sui writer's funding. The faucet needs a person now, so the numbers an
 * operator needs are served rather than left to a 500 on the next draft.
 */
export interface WalletStatusReport {
  address: string;
  checkedAt: string;
  sui: { mist: string; sui: string } | null;
  wal: { units: string; wal: string } | null;
  draftGasBudgetMist: string;
  warnings: Array<{ code: string; message: string }>;
  error?: string;
  cached: boolean;
}

export interface ApiHandlers {
  registry: `0x${string}`;
  /** Present on the real service; a test handler may omit it and get `null` in /health. */
  compiler?(): CompilerStatus;
  /** Present on the real service; a test handler may omit it and get `null` in /health. */
  wallet?(): Promise<WalletStatusReport>;
  /** Where receipt writebacks are published: Morse when configured, raw Walrus otherwise. */
  morse?(): unknown;
  /** Which network storage writes land on, its funding, and which network Seal stays on. Never a key. */
  storage?(): unknown | Promise<unknown>;
  /**
   * What each network can do here, for the site's switch: `configured` for a live registry, and the
   * exact reason when it is not. Never a guess and never a key.
   */
  networks?(): unknown;
  draftAgreement(body: Record<string, unknown>): Promise<unknown>;
  /**
   * Record the registration a payer's wallet sent for a draft, after checking the chain. Public like
   * drafting: the service moves no money, and the receipt proves who paid.
   */
  markRegistered?(agreementId: string, body: Record<string, unknown>): Promise<unknown>;
  createAgreement(body: Record<string, unknown>): Promise<unknown>;
  uploadEvidence(params: { agreementId: string; milestoneId: number }, body: Record<string, unknown>): Promise<unknown>;
  submitEvidence(params: { id: string; m: string }, body: Record<string, unknown>): Promise<unknown>;
  commitEvidence(body: Record<string, unknown>): Promise<unknown>;
  evaluate(params: { id: string; m: string }): Promise<unknown>;
  /**
   * Adjudicate one clause of a submitted milestone with the juror: graded, cited verdict plus the
   * attestation payload and typedData for the verifier to sign. `appeal` runs the strict second pass.
   * Absent on a test handler that never adjudicates.
   */
  adjudicate?(
    params: { id: string; m: string },
    body: Record<string, unknown>,
    options: { appeal: boolean },
  ): Promise<unknown>;
  /** Which juror model will adjudicate, for `/health`. Never the key. */
  juror?(): JurorStatus;
  /**
   * The in-app demo runner: registers a tiny one-stage agreement, submits inline evidence, adjudicates,
   * signs the graded attestation and settles — all with server-held testnet keys. Absent on a service
   * that has no demo keys, and then `/health` reports `demo.configured: false`.
   */
  demoRun?(body: Record<string, unknown>, meta: { ip: string }): Promise<unknown>;
  /**
   * The last demo runs the service kept, so a page can reload a run it started. Returns null when the
   * id is not in the (bounded, in-memory) ledger; the route turns that into a 404 with its reason.
   */
  getDemoRun?(runId: string): unknown | null;
  /** A recorded run looked up by the agreement it settled, for a deep link to the live agreement view. */
  getDemoRunByAgreement?(agreementId: string): unknown | null;
  /**
   * The payee's countersignature on a run that stopped awaiting it. The caller names the signer and
   * the service checks it against the agreement's payee; a decline is recorded, not acted on.
   */
  demoAcceptance?(agreementId: string, body: Record<string, unknown>): Promise<unknown>;
  /** Whether the demo runner has keys, and which registry it targets. Never a key. */
  demoStatus?(): unknown;
  /**
   * Compile agreement prose into a rubric. The compiler may be a model; its output is a proposal,
   * and nothing here signs or registers anything.
   */
  compilePolicy(body: Record<string, unknown>): Promise<unknown>;
  walrusClock(): Promise<unknown>;
  demoActors(): { payer: string; payee: string; verifier: string; walrusWriter: string; registry: string };
  listAgreements(): unknown;
  getAgreement(id: string): unknown;
  /** The agreement's event history (spec v0.2 §5) with a verification result per record. */
  events(id: string, options?: { sync?: boolean }): Promise<unknown>;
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

/**
 * The wallet half of `/health`. A read that throws must not take liveness down with it, so the failure is
 * reported as an unknown funding state instead of an exception.
 */
export async function walletReport(handlers: ApiHandlers): Promise<WalletStatusReport | null> {
  if (!handlers.wallet) return null;
  try {
    return await handlers.wallet();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      address: "unknown",
      checkedAt: new Date().toISOString(),
      sui: null,
      wal: null,
      draftGasBudgetMist: "0",
      warnings: [{ code: "BALANCES_UNAVAILABLE", message: `cannot read the Sui balances: ${message.split("\n")[0]}` }],
      error: message.split("\n")[0] ?? message,
      cached: false,
    };
  }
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

  const demo =
    apiTokens.demo && apiTokens.demoAgreementId
      ? {
          token: apiTokens.demo,
          agreementId: apiTokens.demoAgreementId.toLowerCase(),
          limit: apiTokens.demoRateLimit ?? 12,
        }
      : null;

  const publicToken = apiTokens.public ? { token: apiTokens.public, limit: apiTokens.publicRateLimit ?? 6 } : null;
  const publicHits = new Map<string, { count: number; resetAt: number }>();
  const overPublicLimit = (ip: string): boolean => {
    const now = Date.now();
    const entry = publicHits.get(ip);
    if (!entry || entry.resetAt <= now) {
      publicHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > publicToken!.limit;
  };

  /**
   * Per-IP limiter for the public demo token. Counted before the scope check, so hammering a route
   * the token cannot reach still runs out instead of becoming a free probe loop.
   */
  const hits = new Map<string, { count: number; resetAt: number }>();
  const overLimit = (ip: string): boolean => {
    const now = Date.now();
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > demo!.limit;
  };
  const ipOf = (req: IncomingMessage) =>
    String(
      (Array.isArray(req.headers["x-forwarded-for"])
        ? req.headers["x-forwarded-for"][0]
        : req.headers["x-forwarded-for"]
      )
        ?.split(",")[0]
        ?.trim() ??
        req.socket.remoteAddress ??
        "unknown",
    );

  /** The agreement a request names, so the demo token can be pinned to exactly one. */
  const agreementIn = (path: string, params: Record<string, string>, body: Record<string, unknown>): string => {
    const fromBody = typeof body.agreementId === "string" ? body.agreementId : "";
    if (fromBody) return fromBody.toLowerCase();
    const ref = String(params.id ?? "");
    if (ref.includes(":")) return ref.split(":")[0]!.toLowerCase();
    if (/^0x[0-9a-fA-F]{64}$/.test(ref)) return ref.toLowerCase();
    return path.split("/")[3]?.toLowerCase() ?? "";
  };

  const routes: Array<{
    method: "GET" | "POST";
    path: string;
    /** Authority the route needs. Reads are unguarded. */
    role?: Role;
    /** The public demo token may call this route, for the one whitelisted agreement. */
    demoAllowed?: boolean;
    /** The public token may call this route: drafting an agreement, nothing that moves money. */
    publicAllowed?: boolean;
    /**
     * Reachable with no token at all. Only the demo runner: it spends its own server-held, capped
     * testnet escrow, and guards itself with a per-IP limit and a concurrency cap instead of a secret
     * the browser would have to carry.
     */
    open?: boolean;
    handler: (
      params: Record<string, string>,
      body: Record<string, unknown>,
      query: URLSearchParams,
      ctx: { ip: string },
    ) => Promise<unknown> | unknown;
  }> = [
    { method: "GET", path: "/api/agreements", handler: () => handlers.listAgreements() },
    {
      method: "POST",
      path: "/api/agreements/draft",
      role: "party",
      publicAllowed: true,
      handler: (_p, body) => handlers.draftAgreement(body),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/registered",
      role: "party",
      publicAllowed: true,
      handler: (p, body) => {
        if (!handlers.markRegistered) {
          throw Object.assign(new Error("this service cannot record a registration"), { status: 501 });
        }
        return handlers.markRegistered(String(p.id ?? ""), body);
      },
    },
    {
      method: "POST",
      path: "/api/agreements",
      role: "party",
      publicAllowed: true,
      handler: (_p, body) => handlers.createAgreement(body),
    },
    { method: "GET", path: "/api/agreements/:id", handler: (p) => handlers.getAgreement(p.id as string) },
    {
      method: "GET",
      path: "/api/agreements/:id/events",
      // Reads are unguarded like every other GET; `?sync=1` derives from chain when nothing is stored.
      handler: (p, _body, query) => handlers.events(p.id as string, { sync: query.get("sync") === "1" }),
    },
    {
      method: "POST",
      path: "/api/evidence/upload",
      role: "party",
      demoAllowed: true,
      handler: (_p, body) =>
        handlers.uploadEvidence(
          { agreementId: String(body.agreementId ?? ""), milestoneId: Number(body.milestoneId ?? 0) },
          body,
        ),
    },
    {
      method: "POST",
      path: "/api/milestones/:id/commit",
      role: "party",
      demoAllowed: true,
      handler: (p, body) => handlers.commitEvidence({ ...body, milestoneId: p.id as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/evidence",
      role: "party",
      handler: (p, body) => handlers.submitEvidence({ id: p.id as string, m: p.m as string }, body),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/evaluate",
      role: "verifier",
      handler: (p) => handlers.evaluate({ id: p.id as string, m: p.m as string }),
    },
    {
      method: "POST",
      path: "/api/agreements/:id/milestones/:m/adjudicate",
      role: "verifier",
      // ?appeal=1 runs the strict second pass and returns both verdicts. It is a hook, not arbitration:
      // nothing here decides which verdict wins.
      handler: (p, body, query) => {
        if (!handlers.adjudicate) {
          throw Object.assign(new Error("this service has no adjudicator wired"), { status: 501 });
        }
        return handlers.adjudicate({ id: p.id as string, m: p.m as string }, body, {
          appeal: query.get("appeal") === "1",
        });
      },
    },
    {
      method: "POST",
      path: "/api/policies/compile",
      // Public: compiling prose is drafting, and drafting is what the public token may do.
      role: "party",
      publicAllowed: true,
      handler: (_p, body) => handlers.compilePolicy(body),
    },
    {
      method: "POST",
      path: "/api/demo/run",
      open: true,
      handler: (_p, body, _query, ctx) => {
        if (!handlers.demoRun) {
          throw Object.assign(new Error("this service has no demo runner wired"), { status: 503 });
        }
        return handlers.demoRun(body, { ip: ctx.ip });
      },
    },
    {
      method: "GET",
      path: "/api/demo/runs/:runId",
      handler: (p) => {
        if (!handlers.getDemoRun) {
          throw Object.assign(new Error("this service does not keep a demo run ledger"), { status: 503 });
        }
        const runId = String(p.runId ?? "");
        if (!/^demo_[0-9a-f]{12}$/i.test(runId)) {
          throw Object.assign(new Error('a run id looks like "demo_" and twelve hex characters'), { status: 400 });
        }
        const run = handlers.getDemoRun(runId);
        if (!run) {
          throw Object.assign(new Error("that run is not in the recent ledger; runs are kept in memory for 24 hours"), {
            status: 404,
          });
        }
        return run;
      },
    },
    {
      method: "GET",
      path: "/api/demo/agreements/:agreementId",
      handler: (p) => {
        if (!handlers.getDemoRunByAgreement) {
          throw Object.assign(new Error("this service does not keep a demo run ledger"), { status: 503 });
        }
        const agreementId = String(p.agreementId ?? "");
        if (!/^0x[0-9a-fA-F]{64}$/.test(agreementId)) {
          throw Object.assign(new Error("an agreement id is a 32 byte hex value"), { status: 400 });
        }
        const run = handlers.getDemoRunByAgreement(agreementId);
        if (!run) {
          throw Object.assign(
            new Error("no recent demo run settled that agreement; only runs this service recorded are replayable"),
            { status: 404 },
          );
        }
        return run;
      },
    },
    {
      method: "POST",
      path: "/api/demo/agreements/:agreementId/acceptance",
      // Open like the run itself: it spends the demo payee's own capped escrow and is guarded by the
      // payee check below, not by a browser-held secret.
      open: true,
      handler: (p, body) => {
        if (!handlers.demoAcceptance) {
          throw Object.assign(new Error("this service does not record counterparty signatures"), { status: 503 });
        }
        const agreementId = String(p.agreementId ?? "");
        if (!/^0x[0-9a-fA-F]{64}$/.test(agreementId)) {
          throw Object.assign(new Error("an agreement id is a 32 byte hex value"), { status: 400 });
        }
        return handlers.demoAcceptance(agreementId, body);
      },
    },
    { method: "GET", path: "/api/walrus/clock", handler: () => handlers.walrusClock() },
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
        // Mutations need a token. Reads stay open. A party token drafts and uploads but never
        // attests; only the verifier token evaluates; the demo token is scoped to one agreement.
        // An open route (the demo runner) is exempt: it is public by design and guards itself.
        const openRoute =
          req.method === "POST" && routes.some((route) => route.open && match(route.path, url.pathname) !== null);
        if (req.method !== "GET" && configured && !openRoute) {
          const presentedToken = req.headers["x-api-token"];
          const tokenValue = Array.isArray(presentedToken) ? presentedToken[0] : presentedToken;
          const granted = rolesFor(presentedToken);
          const isDemoToken = Boolean(demo && tokenValue && tokenValue === demo.token);
          const isPublicToken = Boolean(publicToken && tokenValue && tokenValue === publicToken.token);
          if (granted.size === 0 && !isDemoToken && !isPublicToken) {
            send(res, 401, { error: "missing or invalid x-api-token" });
            return;
          }
          req.headers["x-granted-roles"] = [...granted].join(",");
        }
        if (req.method === "GET" && url.pathname === "/health") {
          send(res, 200, {
            ok: true,
            network: config.network,
            chainId: config.arc.chainId,
            registry: handlers.registry,
            explorer: config.arc.explorer,
            networks: handlers.networks?.() ?? null,
            // Which compiler /api/policies/compile will use: the model, or the deterministic stub.
            compiler: handlers.compiler?.() ?? null,
            // Whether the create-and-settle demo can run here, and on which registry. Never a key.
            demo: handlers.demoStatus?.() ?? null,
            // The juror that /adjudicate will use: model id, prompt version, appeal model.
            juror: handlers.juror?.() ?? null,
            // SUI and WAL for the writer, plus any low-balance warning. A funding read that fails is
            // reported here and never fails the health check itself.
            wallet: await walletReport(handlers),
            subscriber: subscriber?.health() ?? null,
            // Bounded log reads, with the last range the endpoint refused: a too-wide window is a
            // chain-growth signal, and it must be readable here rather than inferred from a 500.
            chainLogs: logWindowHealth.snapshot(),
            // Failures the process absorbed instead of dying on, so a silent crash becomes visible.
            guards: processGuards,
            // The write budget actually in force. The SDK's own relay default (30s) is short enough to
            // abort a real upload, so an operator needs to read this rather than infer it from an env file.
            walrus: {
              relay: config.walrus.relay,
              writeTimeoutMs: config.walrus.writeTimeoutMs,
              writeAttempts: config.walrus.writeAttempts,
              publisherFallback: config.walrus.publisherFallback,
            },
            // The storage path receipts take now: a Morse entry by default, the raw blob when unconfigured.
            morse: handlers.morse?.() ?? null,
            // Where bytes are written and where they read back from: the network, the aggregator, the
            // signer, and the Seal leg that deliberately stays on testnet.
            storage: (await handlers.storage?.()) ?? null,
          });
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/docs") {
          send(res, 200, {
            chain: {
              chainId: config.arc.chainId,
              rpc: config.arc.rpc,
              usdc: config.arc.usdc,
              registry: handlers.registry,
              domain: eip712Domain(handlers.registry, config.arc.chainId),
            },
            // The exact preimages the contract hashes. A console that reconstructs these strings
            // by hand will get a different typehash and every attestation will revert.
            eip712: {
              domain: eip712Domain(handlers.registry, config.arc.chainId),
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
            // This service never signs: the console holds the party keys. Tokens still gate the
            // routes that write to Seal/Walrus or read sealed evidence.
            signing: "client-side: the console signs with the acting party's key, including attestations",
            auth: {
              mutations: configured
                ? "x-api-token required; party token for draft/evidence, verifier token for evaluate"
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
          // The receipt is indexed before its blob exists, so these two say what happened to the writeback.
          // They were emitted by the subscriber and never forwarded here, which made a working backend look
          // broken to anyone watching the stream.
          const onReceiptWritten = (payload: unknown) =>
            res.write(`event: receipt-written\ndata: ${JSON.stringify(payload)}\n\n`);
          const onWritebackFailed = (payload: unknown) =>
            res.write(`event: receipt-writeback-failed\ndata: ${JSON.stringify(payload)}\n\n`);
          bus.on("receipt", onReceipt);
          bus.on("agreement", onAgreement);
          bus.on("sui", onSui);
          bus.on("receipt-written", onReceiptWritten);
          bus.on("receipt-writeback-failed", onWritebackFailed);
          req.on("close", () => {
            clearInterval(keepAlive);
            bus.off("receipt", onReceipt);
            bus.off("agreement", onAgreement);
            bus.off("sui", onSui);
            bus.off("receipt-written", onReceiptWritten);
            bus.off("receipt-writeback-failed", onWritebackFailed);
          });
          return;
        }
        for (const route of routes) {
          if (route.method !== req.method) continue;
          const params = match(route.path, url.pathname);
          if (!params) continue;
          const body = req.method === "POST" ? await readJson(req) : {};
          if (route.role && configured) {
            const presented = req.headers["x-api-token"];
            const token = Array.isArray(presented) ? presented[0] : presented;
            const granted = rolesFor(presented);
            if (!granted.has(route.role)) {
              if (publicToken && token === publicToken.token) {
                const ip = ipOf(req);
                if (overPublicLimit(ip)) {
                  console.log(
                    JSON.stringify({ at: new Date().toISOString(), public: true, ip, path: url.pathname, status: 429 }),
                  );
                  send(res, 429, {
                    error: `the public token is limited to ${publicToken.limit} requests a minute`,
                    retryAfterSeconds: 60,
                  });
                  return;
                }
                if (!route.publicAllowed) {
                  console.log(
                    JSON.stringify({ at: new Date().toISOString(), public: true, ip, path: url.pathname, status: 403 }),
                  );
                  send(res, 403, {
                    error: `the public token cannot reach ${url.pathname}; it may only draft an agreement, never attest or withdraw`,
                    scope: "draft",
                  });
                  return;
                }
                console.log(
                  JSON.stringify({ at: new Date().toISOString(), public: true, ip, path: url.pathname, status: 200 }),
                );
                send(res, 200, await route.handler(params, body, url.searchParams, { ip }));
                return;
              }
              // The public demo token: one agreement, evidence routes only, rate limited per IP.
              const usingDemo = Boolean(demo && token === demo.token);
              if (!usingDemo) {
                send(res, 403, { error: `this route needs the ${route.role} token`, role: route.role });
                return;
              }
              const ip = ipOf(req);
              if (overLimit(ip)) {
                console.log(
                  JSON.stringify({ at: new Date().toISOString(), demo: true, ip, path: url.pathname, status: 429 }),
                );
                send(res, 429, {
                  error: `demo token is limited to ${demo!.limit} requests a minute`,
                  retryAfterSeconds: 60,
                });
                return;
              }
              if (!route.demoAllowed) {
                console.log(
                  JSON.stringify({ at: new Date().toISOString(), demo: true, ip, path: url.pathname, status: 403 }),
                );
                send(res, 403, {
                  error: `the demo token cannot reach ${url.pathname}; it may only upload evidence and commit for one agreement`,
                  scope: "evidence",
                });
                return;
              }
              const named = agreementIn(url.pathname, params, body);
              if (named !== demo!.agreementId) {
                console.log(
                  JSON.stringify({
                    at: new Date().toISOString(),
                    demo: true,
                    ip,
                    path: url.pathname,
                    status: 403,
                    agreement: named,
                  }),
                );
                send(res, 403, {
                  error: "the demo token is scoped to a single sandbox agreement",
                  agreementId: demo!.agreementId,
                });
                return;
              }
              console.log(
                JSON.stringify({
                  at: new Date().toISOString(),
                  demo: true,
                  ip,
                  path: url.pathname,
                  status: 200,
                  agreement: named,
                }),
              );
            }
          }
          send(res, 200, await route.handler(params, body, url.searchParams, { ip: ipOf(req) }));
          return;
        }
        send(res, 404, { error: "not found", path: url.pathname });
      } catch (error) {
        // A typed failure carries its own numbers (`body`) so a client can act instead of parsing prose.
        const err = error as Error & { status?: number; body?: Record<string, unknown> };
        send(res, err.status ?? 500, { error: err.message, ...(err.body ?? {}) });
      }
    })();
  });

  return { server, port };
}
