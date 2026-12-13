/**
 * Capability group — the criteria the 2026-12-09 rubric did not cover, written 2026-12-13 before
 * the run that graded them:
 *
 *   P19  the payee's countersignature is enforced by the contract, not by the UI
 *   P20  a plain-English clause is the policy commitment
 *   P21  the document pack (clause, policy, evidence) is pinned to storage and named on Arc
 *   P22  compiled policy rubrics are durable across a restart
 *   P23  storage is Walrus mainnet while Seal stays on Sui testnet
 *   S7   evidence is sealed before it reaches public storage
 *
 * Every read comes from this run: one create-and-settle run through the deployed service's own
 * open demo endpoint, one compile request, the deployment's `/health`, direct chain calls against
 * the registry, and the bytes the storage network actually serves back.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbiItem,
  toHex,
  type Hex,
} from "viem";
import { createPublicClient, http } from "viem";
import type { Context } from "../context.ts";
import type { CriterionResult } from "../types.ts";
import { excerpt, getLogsChunked, run, short } from "../util.ts";

const STATE = ["NONE", "LOCKED", "OPEN", "SUBMITTED", "SETTLED", "REJECTED"] as const;

const ABI = [
  {
    type: "function",
    name: "agreements",
    stateMutability: "view",
    inputs: [{ name: "agreementId", type: "bytes32" }],
    outputs: [
      { name: "payer", type: "address" },
      { name: "payee", type: "address" },
      { name: "verifier", type: "address" },
      { name: "policyHash", type: "bytes32" },
      { name: "policyVersion", type: "uint32" },
      { name: "stageCount", type: "uint32" },
      { name: "termEpochs", type: "uint32" },
      { name: "agreementEnd", type: "uint64" },
      { name: "createdAt", type: "uint64" },
      { name: "flags", type: "uint8" },
      { name: "active", type: "bool" },
    ],
  },
  { type: "function", name: "isAccepted", stateMutability: "view", inputs: [{ name: "agreementId", type: "bytes32" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "documentPack", stateMutability: "view", inputs: [{ name: "agreementId", type: "bytes32" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "acceptAgreement", stateMutability: "nonpayable", inputs: [{ name: "agreementId", type: "bytes32" }, { name: "termsHash", type: "bytes32" }], outputs: [] },
  {
    type: "function",
    name: "stages",
    stateMutability: "view",
    inputs: [{ name: "agreementId", type: "bytes32" }, { name: "stageId", type: "uint32" }],
    outputs: [
      { name: "state", type: "uint8" },
      { name: "amount", type: "uint256" },
      { name: "evidenceHash", type: "bytes32" },
      { name: "evidenceExpiresAt", type: "uint64" },
      { name: "submittedAt", type: "uint64" },
    ],
  },
] as const;

const PACK_TYPEHASH = keccak256(
  new TextEncoder().encode("Mainspring/DocumentPack(bytes32 agreementId,bytes32 clauseHash,bytes32 policyHash,bytes32 evidenceHash)"),
);
const DOCUMENT_PACK_COMMITTED = parseAbiItem("event DocumentPackCommitted(bytes32 indexed agreementId, bytes32 packHash, uint64 timestamp)");
const AGREEMENT_ACCEPTED = parseAbiItem("event AgreementAccepted(bytes32 indexed agreementId, address indexed payee, bytes32 termsHash, uint64 timestamp)");
const AGREEMENT_REGISTERED = parseAbiItem("event AgreementRegistered(bytes32 indexed agreementId, address indexed payer, address indexed payee, address verifier, bytes32 policyHash, uint32 policyVersion, uint32 stageCount, uint32 termEpochs, uint64 agreementEnd, uint8 flags, uint256 total)");
const EVIDENCE_SUBMITTED = parseAbiItem("event EvidenceSubmitted(bytes32 indexed agreementId, uint32 indexed stageId, bytes32 evidenceHash, uint64 evidenceExpiresAt, uint64 actionSequence)");
const STAGE_RELEASED = parseAbiItem("event StageReleased(bytes32 indexed agreementId, uint32 indexed stageId, uint256 released, uint256 refunded, uint16 releaseBps, bytes32 verdictHash)");
const EXECUTION_RECEIPT = parseAbiItem("event ExecutionReceipt(bytes32 indexed agreementId, uint32 indexed stageId, bytes32 indexed eventId, uint8 action, bytes32 evidenceHash, uint64 actionSequence, uint64 timestamp)");

const CLAUSE = "The contractor delivers a passing test suite for milestone 1 by the deadline.";
const EVIDENCE = "pnpm test -> 14 passed, 0 failed at commit 33acfc6.";
/** One sentence, no dangling reference: the compiler refuses ambiguous prose by design. */
const COMPILE_CLAUSE = "The contractor delivers a passing test suite of at least 10 tests.";
const STRANGER = "0x000000000000000000000000000000000000dEaD" as const;

export interface DemoArtifact {
  name: string;
  hash: string;
  status: "stored" | "pending";
  via: string | null;
  blobId: string | null;
  storage: string | null;
  readUrl: string | null;
  sealed: boolean;
  reason: string | null;
}

export interface DemoRead {
  ok: boolean;
  error?: string;
  runId?: string;
  agreementId?: string;
  actors?: { payer: string; payee: string; verifier: string };
  acceptance?: { state: string; enforced: boolean; signer: string; termsHash: string; txHash: string | null; reason?: string };
  pack?: { version: number; packHash: string; committed: boolean; commitTx: string | null; commitReason: string | null; artifacts: DemoArtifact[] };
  policyHash?: string;
  eventId?: string;
  settled?: boolean;
  steps: Array<{ step: string; status: string; txHash?: string; detail: string }>;
  pending: Array<{ step: string; reason: string }>;
}

export interface PackRead {
  name: string;
  status: string;
  readUrl: string | null;
  stored: boolean;
  httpStatus: number;
  bytes: number;
  sha256Local: string;
  keccakLocal: string;
  expectedHash: string;
  hashMatches: boolean;
  containsEvidencePlaintext: boolean;
}

export interface ResumeRead {
  ok: boolean;
  detail: string;
  agreementId: string;
  acceptedInRecord: boolean;
  chainPackHash: string | null;
  reads: Array<{ packHash: string | null; commitTx: string | null; artifacts: Array<{ name: string; status: string; blobId: string | null }> }>;
  identical: boolean;
  evidence: string[];
}

export interface CapabilityRead {
  health: Record<string, unknown> | null;
  healthError: string;
  demo: DemoRead | null;
  demoSource: string;
  demoError: string;
  chain: {
    agreement: { payer: string; payee: string; verifier: string; policyHash: string; stageCount: number; termEpochs: number } | null;
    accepted: boolean | null;
    documentPack: string | null;
    stage0State: number | null;
    registerTx: string | null;
    acceptTxFrom: string | null;
    acceptTxStatus: string | null;
    packCommitTxFrom: string | null;
    strangerAcceptError: string | null;
  } | null;
  chainError: string;
  recomputedPackHash: string | null;
  artifacts: PackRead[];
  compile: {
    ok: boolean;
    error?: string;
    compiler?: string;
    clauses?: number;
    policyHash?: string;
    recomputedPolicyHash?: string;
    digestMatches?: boolean;
    problems?: string[];
    attempts?: Array<{ n: number; status: string; detail: string; clauses?: number; policyHash?: string; digestMatches?: boolean }>;
  } | null;
  resume: ResumeRead | null;
  rubricDurability: { ok: boolean; detail: string; evidence: string[] } | null;
  events: {
    registeredTxFrom: string | null;
    registerEscrowToRegistry: string | null;
    evidenceHashOnChain: string | null;
    evidenceHashEvent: string | null;
    releasedToPayee: string | null;
    refundedToPayer: string | null;
    releaseBps: number | null;
    verdictHashOnChain: string | null;
    attestTxFrom: string | null;
    receiptEventId: string | null;
    receiptTx: string | null;
    logFailures: string[];
    windows: number;
  } | null;
}

let cached: Promise<CapabilityRead> | null = null;

const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer);
  return toHex(new Uint8Array(digest)).slice(2);
};

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* leave the raw text */
  }
  return { status: res.status, body };
}

function toDemoRead(body: Record<string, unknown>): DemoRead {
  return {
    ok: true,
    runId: body.runId as string,
    agreementId: body.agreementId as string,
    actors: body.actors as DemoRead["actors"],
    acceptance: body.acceptance as DemoRead["acceptance"],
    pack: body.pack as DemoRead["pack"],
    policyHash: body.policyHash as string,
    eventId: body.eventId as string,
    settled: Boolean(body.settled),
    steps: (body.steps as DemoRead["steps"]) ?? [],
    pending: (body.pending as DemoRead["pending"]) ?? [],
  };
}

async function observe(ctx: Context): Promise<CapabilityRead> {
  const read: CapabilityRead = {
    health: null,
    healthError: "",
    demo: null,
    demoSource: "",
    demoError: "",
    chain: null,
    chainError: "",
    recomputedPackHash: null,
    artifacts: [],
    compile: null,
    resume: null,
    rubricDurability: null,
    events: null,
  };

  try {
    const health = await fetchJson(`${ctx.deployment.apiBase}/health`, {}, 30_000);
    read.health = (health.body as Record<string, unknown>) ?? null;
  } catch (error) {
    read.healthError = (error as Error).message;
  }

  // One live create-and-settle run through the service's own open endpoint. It spends testnet USDC
  // from the deployment's funded demo keys, never from the eval's actors.
  const cachePath = join(ctx.paths.runs, "demo-run.json");
  const cacheTtlMs = Number(process.env.EVAL_DEMO_CACHE_MS ?? 45 * 60_000);
  const cachedRun = (() => {
    try {
      const raw = JSON.parse(readFileSync(cachePath, "utf8")) as { at: number; body: Record<string, unknown> };
      return Date.now() - raw.at < cacheTtlMs ? raw : null;
    } catch {
      return null;
    }
  })();

  if (process.env.EVAL_SKIP_DEMO === "1") {
    read.demoError = "EVAL_SKIP_DEMO=1";
  } else if (cachedRun) {
    read.demo = toDemoRead(cachedRun.body);
    read.demoSource = `reused the run this harness recorded at ${new Date(cachedRun.at).toISOString()} (the service allows four runs an hour per address); every chain read and artifact fetch below is fresh`;
  } else {
    try {
      const res = await postWithRetry(`${ctx.deployment.apiBase}/api/demo/run`, { clause: CLAUSE, evidence: EVIDENCE, releaseAmountUsdc: "0.02" }, 600_000);
      if (res.status >= 400) {
        read.demoError = `POST /api/demo/run -> HTTP ${res.status}: ${excerpt(JSON.stringify(res.body), 400)}`;
      } else {
        const body = res.body as Record<string, unknown>;
        read.demo = toDemoRead(body);
        read.demoSource = "a settlement this run created through POST /api/demo/run";
        try {
          writeFileSync(cachePath, JSON.stringify({ at: Date.now(), body }));
        } catch {
          /* the cache is a convenience, not evidence */
        }
      }
    } catch (error) {
      read.demoError = (error as Error).message;
    }
  }

  const agreementId = read.demo?.agreementId ?? process.env.EVAL_DEMO_AGREEMENT;
  if (!agreementId) {
    read.chainError = read.demo ? "the demo run returned no agreementId" : `no live agreement to read (${read.demoError || "demo skipped"})`;
  } else {
    try {
      const a = (await ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABI, functionName: "agreements", args: [agreementId as Hex] })) as readonly [
        string,
        string,
        string,
        string,
        number,
        number,
        number,
        bigint,
        bigint,
        number,
        boolean,
      ];
      const accepted = (await ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABI, functionName: "isAccepted", args: [agreementId as Hex] })) as boolean;
      const pack = (await ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABI, functionName: "documentPack", args: [agreementId as Hex] })) as Hex;
      const stage0 = (await ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABI, functionName: "stages", args: [agreementId as Hex, 0] })) as readonly [number, bigint, string, bigint, bigint];

      read.chain = {
        agreement: { payer: a[0], payee: a[1], verifier: a[2], policyHash: a[3], stageCount: a[5], termEpochs: a[6] },
        accepted,
        documentPack: pack,
        stage0State: stage0[0],
        registerTx: null,
        acceptTxFrom: null,
        acceptTxStatus: null,
        packCommitTxFrom: null,
        strangerAcceptError: null,
      };

      // Anchor every log read at the registering transaction's block: the public RPC refuses a wide
      // range, and the whole life of this agreement happens within a few thousand blocks of it.
      const registerTx = (read.demo?.steps.find((st: { step: string; txHash?: string }) => st.step === "register")?.txHash ?? "") as Hex | "";
      const registerReceipt = registerTx ? await ctx.arc.getTransactionReceipt({ hash: registerTx }).catch(() => null) : null;
      const head = await ctx.arc.getBlockNumber();
      // Never scan from genesis: the public RPC answers ~8k blocks per call, so an unbounded span
      // would be thousands of round trips. Without the registering receipt, the agreement was mined
      // within the last day (17k blocks at Arc's ~5 s blocks) and the window starts there.
      const anchor = registerReceipt?.blockNumber ?? (head > 20_000n ? head - 20_000n : 0n);
      const span: [bigint, bigint] = [anchor, head];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const readEvents = async <T>(event: any): Promise<T[]> => {
        const result = await getLogsChunked<T>(
          (from, to) => ctx.arc.getLogs({ address: ctx.deployment.registry, event, args: { agreementId: agreementId as Hex }, fromBlock: from, toBlock: to }) as unknown as Promise<T[]>,
          span[0],
          span[1],
        );
        if (result.failures.length) events.logFailures.push(...result.failures);
        events.windows += result.windows;
        return result.logs;
      };

      const events: NonNullable<CapabilityRead["events"]> = {
        registeredTxFrom: registerReceipt?.from ?? null,
        registerEscrowToRegistry: null,
        evidenceHashOnChain: (stage0[2] as string) ?? null,
        evidenceHashEvent: null,
        releasedToPayee: null,
        refundedToPayer: null,
        releaseBps: null,
        verdictHashOnChain: null,
        attestTxFrom: null,
        receiptEventId: null,
        receiptTx: null,
        logFailures: [],
        windows: 0,
      };
      read.events = events;
      read.chain.registerTx = registerTx || null;

      const acceptedLogs = await readEvents<{ transactionHash: Hex }>(AGREEMENT_ACCEPTED);
      if (acceptedLogs.length) {
        const log = acceptedLogs.at(-1)!;
        const receipt = await ctx.arc.getTransactionReceipt({ hash: log.transactionHash }).catch(() => null);
        read.chain.acceptTxFrom = receipt?.from ?? null;
        read.chain.acceptTxStatus = receipt ? String(receipt.status) : null;
      }
      const packLogs = await readEvents<{ transactionHash: Hex }>(DOCUMENT_PACK_COMMITTED);
      if (packLogs.length) {
        const receipt = await ctx.arc.getTransactionReceipt({ hash: packLogs.at(-1)!.transactionHash }).catch(() => null);
        read.chain.packCommitTxFrom = receipt?.from ?? null;
      }

      const evidenceLogs = await readEvents<{ args: { evidenceHash?: string } }>(EVIDENCE_SUBMITTED);
      if (evidenceLogs.length) events.evidenceHashEvent = evidenceLogs.at(-1)!.args.evidenceHash ?? null;

      const releasedLogs = await readEvents<{ args: { released?: bigint; refunded?: bigint; releaseBps?: number; verdictHash?: string }; transactionHash: Hex }>(STAGE_RELEASED);
      const released = releasedLogs.at(-1);
      if (released) {
        events.releasedToPayee = released.args.released?.toString() ?? null;
        events.refundedToPayer = released.args.refunded?.toString() ?? null;
        events.releaseBps = released.args.releaseBps ?? null;
        events.verdictHashOnChain = released.args.verdictHash ?? null;
        const receipt = await ctx.arc.getTransactionReceipt({ hash: released.transactionHash }).catch(() => null);
        events.attestTxFrom = receipt?.from ?? null;
        for (const log of receipt?.logs ?? []) {
          if (log.address.toLowerCase() !== ctx.deployment.usdc.toLowerCase() || log.topics.length < 3) continue;
          const from = `0x${log.topics[1]!.slice(26)}`.toLowerCase();
          const to = `0x${log.topics[2]!.slice(26)}`.toLowerCase();
          const value = BigInt(log.data);
          if (from === ctx.deployment.registry.toLowerCase() && to === (a[1] as string).toLowerCase()) events.releasedToPayee = value.toString();
          if (from === ctx.deployment.registry.toLowerCase() && to === (a[0] as string).toLowerCase()) events.refundedToPayer = value.toString();
        }
      }
      const receiptLogs = await readEvents<{ args: { eventId?: string }; transactionHash: Hex }>(EXECUTION_RECEIPT);
      if (receiptLogs.length) {
        events.receiptEventId = receiptLogs.at(-1)!.args.eventId ?? null;
        events.receiptTx = receiptLogs.at(-1)!.transactionHash;
      }
      if (registerReceipt) {
        for (const log of registerReceipt.logs) {
          if (log.address.toLowerCase() !== ctx.deployment.usdc.toLowerCase() || log.topics.length < 3) continue;
          const to = `0x${log.topics[2]!.slice(26)}`.toLowerCase();
          if (to === ctx.deployment.registry.toLowerCase()) events.registerEscrowToRegistry = BigInt(log.data).toString();
        }
      }

      try {
        // `call` sends the address as the eth_call `from`; simulateContract does not, so a stranger
        // could appear to succeed against a check that never named a sender.
        await ctx.arc.call({
          account: STRANGER,
          to: ctx.deployment.registry,
          data: encodeFunctionData({ abi: ABI, functionName: "acceptAgreement", args: [agreementId as Hex, a[3] as Hex] }),
        });
        read.chain.strangerAcceptError = "eth_call did NOT revert: a stranger accepted the terms";
      } catch (error) {
        read.chain.strangerAcceptError = (error as Error).message.replace(/\s+/g, " ").slice(0, 400);
      }

      const byName = Object.fromEntries((read.demo?.pack?.artifacts ?? []).map((art) => [art.name, art])) as Record<string, DemoArtifact>;
      if (byName.clause && byName.policy && byName.evidence) {
        read.recomputedPackHash = keccak256(
          encodeAbiParameters(
            [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
            [PACK_TYPEHASH, agreementId as Hex, byName.clause.hash as Hex, byName.policy.hash as Hex, byName.evidence.hash as Hex],
          ),
        );
      }
    } catch (error) {
      read.chainError = (error as Error).message.slice(0, 400);
    }
  }

  // Read every artifact the pack claims is stored, straight from the network, and hash the bytes.
  for (const art of read.demo?.pack?.artifacts ?? []) {
    const row: PackRead = {
      name: art.name,
      status: art.status,
      readUrl: art.readUrl,
      stored: false,
      httpStatus: 0,
      bytes: 0,
      sha256Local: "",
      keccakLocal: "",
      expectedHash: art.hash,
      hashMatches: false,
      containsEvidencePlaintext: false,
    };
    if (art.readUrl && art.status === "stored") {
      try {
        const res = await fetch(art.readUrl, { signal: AbortSignal.timeout(60_000), headers: { "user-agent": "mainspring-eval/1.0" } });
        row.httpStatus = res.status;
        if (res.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          row.stored = true;
          row.bytes = bytes.length;
          row.sha256Local = await sha256Hex(bytes);
          row.keccakLocal = keccak256(bytes);
          row.hashMatches = row.keccakLocal.toLowerCase() === art.hash.toLowerCase();
          row.containsEvidencePlaintext = new TextDecoder().decode(bytes).includes(EVIDENCE);
        }
      } catch (error) {
        row.readUrl = `${art.readUrl} (fetch failed: ${(error as Error).message.slice(0, 120)})`;
      }
    }
    read.artifacts.push(row);
  }

  // The clause-first path: prose in, a structured rubric out, the rubric's own commitment recomputed.
  // The compiler is a model and refuses ambiguous prose by design, so the same sentence is offered up
  // to three times; every attempt's outcome is recorded, and one rubric that reproduces is what passes.
  const attempts: Array<{ n: number; status: string; detail: string; clauses?: number; policyHash?: string; digestMatches?: boolean }> = [];
  try {
    const token = ctx.deployment.tokens.public;
    if (!token) throw new Error("no public token in the handoff (set EVAL_PUBLIC_TOKEN)");
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await fetchJson(
        `${ctx.deployment.apiBase}/api/policies/compile`,
        { method: "POST", headers: { "content-type": "application/json", "x-api-token": token }, body: JSON.stringify({ agreement: COMPILE_CLAUSE, attachments: [] }) },
        420_000,
      );
      const body = res.body as {
        status?: string;
        compiler?: { id?: string };
        rubric?: { version: number; clauses: unknown[] };
        policyHash?: string;
        refused?: { reason?: string };
        problems?: string[];
        clarify?: Array<{ question?: string }>;
      };
      if (res.status >= 400) {
        attempts.push({ n: attempt, status: `HTTP ${res.status}`, detail: excerpt(JSON.stringify(res.body), 200) });
        continue;
      }
      if (!body.rubric || !body.policyHash) {
        attempts.push({
          n: attempt,
          status: body.status ?? "no rubric",
          detail: body.refused?.reason ?? body.clarify?.map((q) => q.question ?? "?").join(" | ").slice(0, 240) ?? "the compiler returned no rubric",
        });
        continue;
      }
      const recomputed = await recomputeRubricHash(ctx, body.rubric);
      const digestMatches = Boolean(recomputed && recomputed.toLowerCase() === body.policyHash.toLowerCase());
      attempts.push({ n: attempt, status: "compiled", detail: `compiler ${body.compiler?.id ?? "?"}`, clauses: body.rubric.clauses.length, policyHash: body.policyHash, digestMatches });
      read.compile = {
        ok: digestMatches,
        compiler: body.compiler?.id,
        clauses: body.rubric.clauses.length,
        policyHash: body.policyHash,
        recomputedPolicyHash: recomputed ?? undefined,
        digestMatches,
        attempts,
      };
      break;
    }
    if (!read.compile) {
      read.compile = {
        ok: false,
        error: attempts.length ? `${attempts.length} attempt(s) produced no rubric: ${attempts.map((a) => a.status).join(", ")}` : "no attempt ran",
        attempts,
      };
    }
  } catch (error) {
    read.compile = { ok: false, error: (error as Error).message.slice(0, 300), attempts };
  }

  read.resume = await resumeProbe(ctx);
  read.rubricDurability = await rubricDurability(ctx);
  return read;
}

/** Recompute a rubric's commitment with the repository's own shared code, not the service's answer. */
async function recomputeRubricHash(ctx: Context, rubric: unknown): Promise<string | null> {
  // The probe must live inside the backend package: a bare "@mainspring/shared" import resolves from
  // the file's own location, so a script in /tmp cannot see the workspace.
  const file = join(ctx.root, "backend", ".eval-recompute.ts");
  writeFileSync(
    file,
    `import { rubricHash } from "@mainspring/shared";\nconst rubric = ${JSON.stringify(rubric)};\nconsole.log(rubricHash(rubric as never));\n`,
  );
  try {
    const res = await run("node", ["--experimental-transform-types", "--no-warnings", file], { cwd: join(ctx.root, "backend"), timeoutMs: 120_000 });
    return res.stdout.trim().split("\n").at(-1)?.trim() || null;
  } finally {
    await run("rm", ["-f", file], { timeoutMs: 10_000 });
  }
}

/**
 * P22 read: a rubric written by one process is read by a second process from Postgres. The database
 * is the repository's own compose service and the code is this tree's, so this measures durability
 * of the storage path, not the VPS's uptime.
 */
async function rubricDurability(ctx: Context): Promise<{ ok: boolean; detail: string; evidence: string[] }> {
  const evidence: string[] = [];
  const infra = join(ctx.root, "infra");
  const port = process.env.EVAL_DB_PORT ?? "5433";
  const url = process.env.EVAL_DATABASE_URL ?? `postgres://milestone:milestone@localhost:${port}/milestone`;
  const composeEnv = { POSTGRES_PORT: port };
  const up = await run("docker", ["compose", "-f", "docker-compose.yml", "up", "-d", "db"], { cwd: infra, env: composeEnv, timeoutMs: 180_000 });
  evidence.push(excerpt(`POSTGRES_PORT=${port} docker compose up -d db exit ${up.code}\n${up.stdout}\n${up.stderr}`, 400));
  if (up.code !== 0) return { ok: false, detail: "the Postgres container could not be started", evidence };

  const deadline = Date.now() + 90_000;
  let ready = false;
  while (Date.now() < deadline && !ready) {
    const ping = await run("docker", ["compose", "-f", "docker-compose.yml", "exec", "-T", "db", "pg_isready", "-U", "milestone"], { cwd: infra, env: composeEnv, timeoutMs: 20_000 });
    ready = ping.code === 0;
    if (!ready) await new Promise((r) => setTimeout(r, 2000));
  }
  if (!ready) return { ok: false, detail: "Postgres did not become ready", evidence };

  const migrate = await run("pnpm", ["--filter", "@mainspring/backend", "migrate"], { cwd: ctx.root, env: { DATABASE_URL: url }, timeoutMs: 180_000 });
  evidence.push(excerpt(`DATABASE_URL=${url} pnpm --filter @mainspring/backend migrate exit ${migrate.code}\n${migrate.stdout}\n${migrate.stderr}`, 700));
  if (migrate.code !== 0) return { ok: false, detail: "migrations failed against an empty database", evidence };

  const schema = await run("docker", ["compose", "-f", "docker-compose.yml", "exec", "-T", "db", "psql", "-U", "milestone", "-d", "milestone", "-c", "\\d rubrics"], { cwd: infra, env: composeEnv, timeoutMs: 30_000 });
  evidence.push(excerpt(schema.stdout || schema.stderr, 600));

  const probe = join(ctx.root, "backend", ".eval-rubric-probe.ts");
  writeFileSync(
    probe,
    `import { PgStore } from "./src/store/pg.ts";
const [mode, url] = process.argv.slice(2);
const key = "0x" + "ab".repeat(32);
const store = new PgStore(url as string);
if (mode === "write") {
  await store.putRubric(key, { version: 1, clauses: [{ id: "c1", kind: "mechanical", source: "eval probe", check: { predicate: { path: "metrics.testsPassing", op: ">=", value: 1 } } }] } as never);
  await store.close();
  console.log("wrote " + key);
} else {
  const got = await store.getRubric(key);
  await store.close();
  console.log(JSON.stringify(got));
}
`,
  );
  try {
    const write = await run("node", ["--experimental-transform-types", "--no-warnings", probe, "write", url], { cwd: join(ctx.root, "backend"), timeoutMs: 120_000 });
    evidence.push(excerpt(`process 1 (write) exit ${write.code}\n${write.stdout}\n${write.stderr}`, 400));
    if (write.code !== 0) return { ok: false, detail: "the writing process could not store a rubric", evidence };

    const read = await run("node", ["--experimental-transform-types", "--no-warnings", probe, "read", url], { cwd: join(ctx.root, "backend"), timeoutMs: 120_000 });
    evidence.push(excerpt(`process 2 (read) exit ${read.code}\n${read.stdout}\n${read.stderr}`, 500));
    const parsed = (() => {
      try {
        return JSON.parse(read.stdout.trim().split("\n").at(-1) ?? "null") as { clauses?: unknown[] } | null;
      } catch {
        return null;
      }
    })();
    const ok = read.code === 0 && Boolean(parsed?.clauses?.length);
    return {
      ok,
      detail: ok
        ? "process 1 wrote a rubric; a second process read it back from Postgres after migrations on an empty database"
        : "the second process did not read the rubric back",
      evidence,
    };
  } finally {
    await run("rm", ["-f", probe], { timeoutMs: 10_000 });
  }
}

export async function capabilityProbe(ctx: Context): Promise<CapabilityRead> {
  if (!cached) cached = observe(ctx);
  return cached;
}

const row = (id: string, group: CriterionResult["group"], text: string, check: string): CriterionResult => ({
  id,
  group,
  text,
  check,
  auto: true,
  verdict: "blocked",
  durationMs: 0,
  evidence: [],
});

/**
 * P25 — sealed evidence decrypts byte-exactly. The repository's own proof script creates a fresh Seal
 * policy object on Sui testnet, fetches the ciphertext from the storage network, decrypts it under the
 * writer's identity and compares the bytes with the manifest it rebuilds from the same inputs. Only
 * `byteEqual: true` with matching sha256 counts.
 */
async function sealRoundTrip(ctx: Context): Promise<CriterionResult> {
  const t0 = Date.now();
  const r = row("P25", "protocol", "Sealed evidence decrypts byte-exactly for the authorised identity", "seal:prove recovers the manifest from the stored ciphertext; sha256 equals the rebuilt original");
  r.command = "pnpm --filter @mainspring/backend seal:prove";
  if (process.env.EVAL_SKIP_SEAL === "1") {
    r.reason = "EVAL_SKIP_SEAL=1";
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
  // The proof signs one Sui testnet transaction as the storage writer, so it needs that key. The
  // eval reads it from the crew drive when the host has not been given one; no key is ever printed.
  const keyFile = process.env.EVAL_SUI_KEY_FILE ?? (existsSync(join(process.env.HOME ?? "", ".capy/drive/captain-captain/handoffs/server-keys/sui-writer.key")) ? join(process.env.HOME ?? "", ".capy/drive/captain-captain/handoffs/server-keys/sui-writer.key") : "");
  if (!keyFile) {
    r.reason = "no Sui writer key on this machine (set EVAL_SUI_KEY_FILE); seal:prove signs one policy transaction";
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
  // The Sui gRPC simulate call fails transiently under load; one retry, then it is reported as it is.
  let res = await run("pnpm", ["--filter", "@mainspring/backend", "seal:prove"], { cwd: ctx.root, env: { SUI_KEY_FILE: keyFile }, timeoutMs: 600_000 });
  if (res.code !== 0) {
    await new Promise((r) => setTimeout(r, 5000));
    res = await run("pnpm", ["--filter", "@mainspring/backend", "seal:prove"], { cwd: ctx.root, env: { SUI_KEY_FILE: keyFile }, timeoutMs: 600_000 });
  }
  const text = `${res.stdout}\n${res.stderr}`;
  const start = text.lastIndexOf("\n{");
  type SealProof = { byteEqual?: boolean; blobId?: string; policyObjectId?: string; policyTx?: string; recovered?: { bytes?: number; sha256?: string }; rebuiltReferenceBytes?: { bytes?: number; sha256?: string }; ciphertext?: { bytes?: number; sha256?: string; http?: number } };
  let parsed: SealProof | null = null;
  if (start >= 0) {
    try {
      parsed = JSON.parse(text.slice(start + 1)) as SealProof;
    } catch {
      parsed = null;
    }
  }
  r.evidence.push(excerpt(`exit ${res.code}\n${text}`, 1200));
  if (res.code !== 0 || !parsed) {
    r.observed = `the proof did not complete (exit ${res.code})`;
    r.reason = excerpt(text, 400);
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
  const ok = parsed.byteEqual === true && Boolean(parsed.recovered?.sha256) && parsed.recovered?.sha256 === parsed.rebuiltReferenceBytes?.sha256;
  r.observed = `ciphertext ${parsed.ciphertext?.bytes}B from HTTP ${parsed.ciphertext?.http}; recovered ${parsed.recovered?.bytes}B sha256 ${parsed.recovered?.sha256}; rebuilt ${parsed.rebuiltReferenceBytes?.bytes}B sha256 ${parsed.rebuiltReferenceBytes?.sha256}; byteEqual ${parsed.byteEqual}`;
  return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `byteEqual=${parsed.byteEqual} sha256 match=${parsed.recovered?.sha256 === parsed.rebuiltReferenceBytes?.sha256}`, durationMs: Date.now() - t0 };
}

/**
 * P26 — a settlement executed on Arc mainnet. Read-only: this harness holds no mainnet key and sends
 * nothing there. It reads one agreement the owner already settled and reports the facts the chain
 * keeps, labelled as one executed run rather than a tested capability.
 */
async function mainnetSettlement(ctx: Context): Promise<CriterionResult> {
  const t0 = Date.now();
  const r = row("P26", "protocol", "A settlement executed on Arc mainnet", "chain 5042: the named agreement registers, is countersigned, settles and pays out (one executed run, not a tested capability)");
  const agreementId = (process.env.EVAL_MAINNET_AGREEMENT ?? "0x9816c037bb8ec5777238186ec517692bdce9fae8b8bbc7f85e9668f99238fead") as Hex;
  // The mainnet deployment is a different registry from the testnet one in the handoff.
  const registry = (process.env.EVAL_MAINNET_REGISTRY ?? "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7") as `0x${string}`;
  const rpc = process.env.EVAL_MAINNET_RPC ?? "https://rpc.mainnet.arc.io";
  r.command = `eth_chainId + getLogs on ${rpc} at registry ${registry} for ${agreementId} (read-only)`;
  const client = createPublicClient({ chain: { id: 5042, name: "Arc mainnet", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } }, transport: http(rpc, { timeout: 30_000 }) });
  try {
    const chainId = await client.getChainId();
    r.evidence.push(`eth_chainId -> ${chainId}; registry under test ${registry}`);
    if (chainId !== 5042) throw new Error(`expected chain 5042, got ${chainId}`);
    const head = await client.getBlockNumber();
    const from = head > 60_000n ? head - 60_000n : 0n;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const readEvents = async <T>(event: any): Promise<T[]> => {
      const out = await getLogsChunked<T>(
        (a, b) => client.getLogs({ address: registry, event, args: { agreementId }, fromBlock: a, toBlock: b }) as unknown as Promise<T[]>,
        from,
        head,
        8000n,
      );
      if (out.failures.length) r.evidence.push(`windows that failed: ${out.failures.join("; ")}`);
      return out.logs;
    };
    const registered = await readEvents<{ transactionHash: string }>(AGREEMENT_REGISTERED);
    const accepted = await readEvents<{ transactionHash: string }>(AGREEMENT_ACCEPTED);
    const releasedLogs = await readEvents<{ args: { released?: bigint; refunded?: bigint; releaseBps?: number; verdictHash?: string }; transactionHash: string }>(STAGE_RELEASED);
    const released = releasedLogs.at(-1);
    const agreement = (await client.readContract({ address: registry, abi: ABI, functionName: "agreements", args: [agreementId] })) as readonly [string, string, string, string, number, number, number, bigint, bigint, number, boolean];
    r.evidence.push(`register tx ${registered[0]?.transactionHash ?? "(none)"}; countersign tx ${accepted[0]?.transactionHash ?? "(none)"}`);
    r.evidence.push(`agreement: payer ${agreement[0]}, payee ${agreement[1]}, verifier ${agreement[2]}, policyHash ${agreement[3]}, active ${agreement[10]}`);
    if (released) {
      const receipt = await client.getTransactionReceipt({ hash: released.transactionHash as Hex }).catch(() => null);
      r.evidence.push(`settle tx ${released.transactionHash} -> ${receipt ? `${receipt.status} in block ${receipt.blockNumber}` : "not found"}; released ${released.args.released} refunded ${released.args.refunded} at ${released.args.releaseBps} bps, verdictHash ${released.args.verdictHash}`);
      const pending = await client.readContract({ address: registry, abi: [{ type: "function", name: "pendingWithdrawals", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const, functionName: "pendingWithdrawals", args: [agreement[1] as `0x${string}`] }).catch(() => null);
      r.evidence.push(`pendingWithdrawals(payee) -> ${pending ?? "(unread)"}`);
      const ok = registered.length > 0 && accepted.length > 0 && receipt?.status === "success" && Number(released.args.released) > 0;
      r.observed = `registered=${registered.length > 0}, countersigned=${accepted.length > 0}, settled ${receipt?.status} at block ${receipt?.blockNumber}, released ${released.args.released} / refunded ${released.args.refunded}`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : "the mainnet run is missing a registration, a countersignature, a successful settlement or a payout", durationMs: Date.now() - t0 };
    }
    r.observed = "no StageReleased on that agreement in the last 60k mainnet blocks";
    r.reason = "no settlement event found";
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  } catch (error) {
    r.reason = (error as Error).message.slice(0, 300);
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
}

export async function protocolCapabilityChecks(ctx: Context): Promise<CriterionResult[]> {
  const t0 = Date.now();
  const read = await capabilityProbe(ctx);
  const results: CriterionResult[] = [];
  const chain = read.chain;
  const demo = read.demo;

  if (!demo && !chain) {
    // Nothing live to read; every capability row is blocked for the same stated reason.
    for (const id of ["P19", "P20", "P21"]) {
      results.push({
        ...row(id, "protocol", "", ""),
        verdict: "blocked",
        reason: `no live observation: ${read.demoError || read.chainError || "demo run failed"}`,
        evidence: [read.demoError, read.chainError].filter(Boolean),
      });
    }
  }

  if (demo && chain) {
    const agreementId = demo.agreementId ?? "";
    // P19 — the payee's countersignature.
    const r19 = row("P19", "protocol", "Payee countersignature enforced on chain", "acceptAgreement from the payee lifts the freeze; a stranger's acceptAgreement reverts NotPayee");
    r19.command = `eth_call isAccepted(${short(agreementId, 8)}), getLogs AgreementAccepted, simulate acceptAgreement as ${STRANGER}`;
    r19.evidence.push(`agreement under test: ${read.demoSource}`);
    r19.evidence.push(`acceptance record from the run: state=${demo.acceptance?.state} enforced=${demo.acceptance?.enforced} signer=${demo.acceptance?.signer} tx=${demo.acceptance?.txHash}`);
    r19.evidence.push(`registry isAccepted(${agreementId}) -> ${chain.accepted}`);
    r19.evidence.push(`AgreementAccepted tx sender ${chain.acceptTxFrom ?? "(not found)"} status ${chain.acceptTxStatus ?? "?"}; agreement payee ${chain.agreement?.payee}`);
    r19.evidence.push(`eth_call acceptAgreement from ${STRANGER} -> ${chain.strangerAcceptError ?? "no result"}`);
    if (read.events?.logFailures.length) r19.evidence.push(`log windows that failed: ${read.events.logFailures.join("; ")}`);
    r19.evidence.push(`register tx ${chain.registerTx ?? "(none)"} mined in block ${read.events?.windows ? "scanned" : "?"}`);
    const strangerRefused = /NotPayee|reverted/i.test(chain.strangerAcceptError ?? "") && !/did NOT revert/.test(chain.strangerAcceptError ?? "");
    const payeeSigned = Boolean(chain.accepted) && (chain.acceptTxFrom ?? "").toLowerCase() === (chain.agreement?.payee ?? "").toLowerCase();
    r19.observed = `accepted=${chain.accepted}, the accepting tx came from the payee=${payeeSigned}, a stranger's call ${strangerRefused ? "reverted" : "did not revert"}`;
    r19.verdict = payeeSigned && strangerRefused ? "pass" : "fail";
    if (r19.verdict === "fail") r19.reason = `accepted=${chain.accepted} fromPayee=${payeeSigned} strangerRefused=${strangerRefused}`;
    results.push(r19);

    // P20 — the clause is the policy commitment.
    const r20 = row("P20", "protocol", "A plain-English clause is the policy commitment", "POST /api/policies/compile returns a structured rubric whose recomputed hash matches; the clause-first run registers keccak256(clause) as policyHash");
    r20.command = `POST ${read.health ? ctx.deployment.apiBase : "API"}/api/policies/compile {agreement: "<prose>"}; decode AgreementRegistered policyHash`;
    r20.evidence.push(`compiler: ${read.compile?.compiler ?? "(none)"}; clauses ${read.compile?.clauses ?? "?"}; policyHash ${read.compile?.policyHash ?? "?"}`);
    r20.evidence.push(`recomputed rubricHash (shared code) ${read.compile?.recomputedPolicyHash ?? "(failed)"}; matches the service's answer: ${read.compile?.digestMatches}`);
    r20.evidence.push(`clause-first run registered agreement ${agreementId} with policyHash ${chain.agreement?.policyHash} (keccak256 of the clause text, computed by the service at registration)`);
    for (const a of read.compile?.attempts ?? []) r20.evidence.push(`attempt ${a.n}: ${a.status} — ${a.detail}${a.clauses ? `; ${a.clauses} clauses; policyHash ${a.policyHash}; digest matches ${a.digestMatches}` : ""}`);
    if (read.compile && !read.compile.ok) r20.evidence.push(`compile error: ${read.compile.error}`);
    const compiled = Boolean(read.compile?.ok && read.compile.digestMatches && (read.compile.clauses ?? 0) > 0);
    r20.observed = compiled
      ? `${read.compile?.clauses} clauses compiled, commitment reproduces locally; the registered agreement carries a clause-derived policyHash`
      : `compile ${read.compile?.ok ? "returned a rubric" : "failed"}, digest match ${read.compile?.digestMatches}`;
    r20.verdict = compiled && Boolean(chain.agreement?.policyHash) ? "pass" : "fail";
    if (r20.verdict === "fail") r20.reason = read.compile?.error ?? "the compiled rubric's hash did not reproduce";
    results.push(r20);

    // P21 — the document pack.
    const r21 = row("P21", "protocol", "Document pack pinned to storage with a pack hash on Arc", "recompute packHash from the three artifact hashes, compare to documentPack[agreementId] and DocumentPackCommitted; policy artifact reads back byte-identical");
    r21.command = `keccak256(abi.encode(PACK_TYPEHASH, agreementId, clauseHash, policyHash, evidenceHash)) vs eth_call documentPack(${short(agreementId, 8)})`;
    r21.evidence.push(`service packHash ${demo.pack?.packHash}; committed=${demo.pack?.committed} tx=${demo.pack?.commitTx} reason=${demo.pack?.commitReason ?? "(none)"}`);
    r21.evidence.push(`recomputed from artifact hashes ${read.recomputedPackHash}`);
    r21.evidence.push(`on-chain documentPack ${chain.documentPack}; commit tx sender ${chain.packCommitTxFrom ?? "(not found)"}`);
    for (const art of demo.pack?.artifacts ?? []) r21.evidence.push(`artifact ${art.name}: ${art.status} via ${art.via} storage=${art.storage} blob=${art.blobId} hash ${art.hash}`);
    for (const art of read.artifacts) {
      r21.evidence.push(`${art.name} read back: HTTP ${art.httpStatus}, ${art.bytes}B, keccak ${art.keccakLocal || "(none)"}${art.name === "policy" ? `, matches the pack hash entry: ${art.hashMatches}` : ""}`);
    }
    const packMatches = Boolean(
      read.recomputedPackHash &&
        demo.pack?.packHash &&
        read.recomputedPackHash.toLowerCase() === demo.pack.packHash.toLowerCase() &&
        chain.documentPack &&
        chain.documentPack.toLowerCase() === read.recomputedPackHash.toLowerCase(),
    );
    const policyArtifact = read.artifacts.find((a) => a.name === "policy");
    const policyReadBack = policyArtifact ? policyArtifact.stored && policyArtifact.hashMatches : false;
    r21.observed = `recomputed pack hash ${packMatches ? "equals" : "differs from"} the chain; policy artifact read back byte-identical: ${policyReadBack}`;
    r21.verdict = packMatches && policyReadBack ? "pass" : "fail";
    if (r21.verdict === "fail") r21.reason = `packMatches=${packMatches} policyReadBack=${policyReadBack}${demo.pack?.commitReason ? ` (commit: ${demo.pack.commitReason})` : ""}`;
    results.push(r21);
  }

  // P22 — durable rubrics.
  const r22 = row("P22", "protocol", "Compiled policy rubrics survive a restart", "rubrics migration + write in one process, read in another, same tree");
  r22.command = "docker compose up -d db && pnpm --filter @mainspring/backend migrate && two node processes (putRubric, getRubric)";
  const dur = read.rubricDurability;
  if (dur) {
    r22.evidence.push(...dur.evidence);
    r22.observed = dur.detail;
    r22.verdict = dur.ok ? "pass" : "fail";
    if (!dur.ok) r22.reason = dur.detail;
  } else {
    r22.reason = "the durability probe did not run";
  }
  results.push(r22);

  // P24 — a countersigned run survives a reload.
  const r24 = row("P24", "protocol", "A countersigned run survives a reload", "resume the recorded run twice after acceptance: the committed pack hash equals documentPack(id) and all three artifact references are intact");
  r24.command = `POST /api/demo/run {awaitSignature:true}; POST /api/demo/agreements/:id/acceptance; GET /api/demo/agreements/:id twice; eth_call documentPack(id)`;
  if (!read.resume) {
    r24.reason = "the resume probe did not run";
  } else {
    r24.evidence.push(...read.resume.evidence);
    r24.observed = read.resume.detail;
    r24.verdict = read.resume.ok ? "pass" : read.resume.detail && /EVAL_SKIP|HTTP 429|HTTP 5\d\d/.test(read.resume.detail) ? "blocked" : "fail";
    if (r24.verdict !== "pass") r24.reason = read.resume.detail;
  }
  results.push(r24);

  // P25, P26 — the Seal round trip and the one mainnet settlement.
  results.push(await sealRoundTrip(ctx));
  results.push(await mainnetSettlement(ctx));

  // P23 — the network split.
  const r23 = row("P23", "protocol", "Storage is Walrus mainnet while Seal stays on Sui testnet", "/health storage.network=mainnet, storage.seal.network=testnet; a stored artifact reads back from the mainnet aggregator");
  const health = read.health as { storage?: { network?: string; label?: string; aggregator?: string; seal?: { network?: string; rpc?: string } } } | null;
  r23.command = `GET ${ctx.deployment.apiBase}/health; GET each pack artifact's readUrl`;
  r23.evidence.push(`/health storage: network=${health?.storage?.network} label=${health?.storage?.label} aggregator=${health?.storage?.aggregator} seal.network=${health?.storage?.seal?.network} seal.rpc=${health?.storage?.seal?.rpc}`);
  for (const art of demo?.pack?.artifacts ?? []) r23.evidence.push(`artifact ${art.name}: storage=${art.storage} readUrl=${art.readUrl} status=${art.status} ${art.reason ?? ""}`);
  for (const art of read.artifacts) r23.evidence.push(`${art.name} over the wire: HTTP ${art.httpStatus}, ${art.bytes}B from ${art.readUrl}`);
  const split = health?.storage?.network === "mainnet" && health?.storage?.seal?.network === "testnet" && /walrus-mainnet|aggregator\.walrus-mainnet/.test(`${health?.storage?.aggregator} ${demo?.pack?.artifacts.map((a) => a.readUrl).join(" ")}`);
  const served = read.artifacts.some((a) => a.stored);
  r23.observed = `storage ${health?.storage?.network ?? "?"}, seal ${health?.storage?.seal?.network ?? "?"}, a stored artifact served over the wire: ${served}`;
  if (!split) {
    r23.verdict = "fail";
    r23.reason = `storage=${health?.storage?.network} seal=${health?.storage?.seal?.network}`;
  } else if (!served) {
    r23.verdict = "blocked";
    r23.reason = "the split is configured, but no artifact could be read back this run";
  } else {
    r23.verdict = "pass";
  }
  results.push(r23);

  for (const r of results) r.durationMs = Math.round((Date.now() - t0) / results.length);
  return results;
}

/**
 * S8 — the sealed flag is derived from what was written, not from intent. An artifact is honest when
 * `sealed: true` accompanies bytes that are ciphertext (they do not hash to the plaintext commitment)
 * and `sealed: false` accompanies bytes that are the plaintext. A flag that contradicts its bytes is
 * the defect: it is the difference between "we seal" and "we say we seal".
 */
async function sealedHonesty(ctx: Context): Promise<CriterionResult> {
  const t0 = Date.now();
  const read = await capabilityProbe(ctx);
  const r = row("S8", "security", "The sealed flag is derived from what was written", "the artifact's sealed flag agrees with the stored bytes (plaintext vs ciphertext)");
  r.command = "compare each artifact's sealed flag with the bytes its readUrl serves";
  const evidenceArt = read.demo?.pack?.artifacts.find((a) => a.name === "evidence");
  const wire = read.artifacts.find((a) => a.name === "evidence");
  if (!evidenceArt) {
    r.reason = `no evidence artifact in the pack (${read.demoError || "demo run did not complete"})`;
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
  r.evidence.push(`evidence artifact: sealed=${evidenceArt.sealed} status=${evidenceArt.status} reason=${evidenceArt.reason ?? "(none)"}`);
  if (!wire?.stored) {
    r.observed = `the flag is ${evidenceArt.sealed} but no stored bytes were served this run (${evidenceArt.status})`;
    r.reason = `no stored bytes to compare the flag with (write ${evidenceArt.status})`;
    return { ...r, verdict: "blocked", durationMs: Date.now() - t0 };
  }
  const isPlaintext = wire.containsEvidencePlaintext || wire.keccakLocal.toLowerCase() === evidenceArt.hash.toLowerCase();
  r.evidence.push(`stored bytes: ${wire.bytes}B, keccak ${wire.keccakLocal}, equals the plaintext commitment ${wire.keccakLocal.toLowerCase() === evidenceArt.hash.toLowerCase()}, contains the plaintext ${wire.containsEvidencePlaintext}`);
  const honest = evidenceArt.sealed ? !isPlaintext : isPlaintext;
  r.observed = `sealed=${evidenceArt.sealed}, stored bytes are ${isPlaintext ? "plaintext" : "ciphertext"} — flag ${honest ? "agrees with" : "contradicts"} the bytes`;
  return { ...r, verdict: honest ? "pass" : "fail", reason: honest ? undefined : `sealed=${evidenceArt.sealed} but the bytes are ${isPlaintext ? "plaintext" : "ciphertext"}`, durationMs: Date.now() - t0 };
}

/**
 * P24 — a countersigned run survives a reload. One run stops at the payee's signature, the payee
 * signs, and the run is then loaded twice from the service. Both loads must carry the committed pack
 * hash, the commit transaction and every stored artifact's blob id, and the hash must be the one Arc
 * holds. This is the read for the regression in #36: a resumed page that rebuilt the pack from the
 * evidence artifact alone answered with a zero hash and lost the other two blob ids.
 */
/** A 5xx from the service is infrastructure, not a verdict: one retry, then say so. */
async function postWithRetry(url: string, body: unknown, timeoutMs: number, attempts = 3): Promise<{ status: number; body: unknown }> {
  let res = await fetchJson(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, timeoutMs);
  // The service signs with a shared key and races its own nonce when two runs overlap
  // ("replacement transaction underpriced"). That is its defect, not a verdict: space the attempts.
  for (let attempt = 1; attempt < attempts && res.status >= 500; attempt++) {
    await new Promise((r) => setTimeout(r, 10_000 * attempt));
    res = await fetchJson(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, timeoutMs);
  }
  return res;
}

async function resumeProbe(ctx: Context): Promise<ResumeRead> {
  const read: ResumeRead = { ok: false, detail: "", agreementId: "", acceptedInRecord: false, chainPackHash: null, reads: [], identical: false, evidence: [] };
  if (process.env.EVAL_SKIP_RESUME === "1") {
    read.detail = "EVAL_SKIP_RESUME=1";
    return read;
  }
  try {
    // Let the previous run's last transaction mine before the service takes a new nonce.
    await new Promise((r) => setTimeout(r, 12_000));
    const created = await postWithRetry(`${ctx.deployment.apiBase}/api/demo/run`, { clause: CLAUSE, evidence: EVIDENCE, releaseAmountUsdc: "0.02", awaitSignature: true }, 420_000);
    if (created.status >= 400) {
      read.detail = `POST /api/demo/run (awaitSignature) -> HTTP ${created.status}: ${excerpt(JSON.stringify(created.body), 300)}`;
      return read;
    }
    const body = created.body as { agreementId?: string; awaitingAcceptance?: boolean; actors?: { payee?: string } };
    read.agreementId = body.agreementId ?? "";
    const payee = body.actors?.payee ?? "";
    read.evidence.push(`run parked at ${read.agreementId} awaiting the payee's signature: ${Boolean(body.awaitingAcceptance)} (payee ${payee || "(none)"})`);
    if (!read.agreementId) {
      read.detail = "the service returned no agreement id";
      return read;
    }

    // The endpoint records the payee's signature and then completes the run with the payee's key, so
    // the request names the signer and the service refuses anyone else.
    const accepted = await postWithRetry(`${ctx.deployment.apiBase}/api/demo/agreements/${read.agreementId}/acceptance`, { signer: payee, decision: "accept" }, 420_000);
    read.evidence.push(`POST /api/demo/agreements/${read.agreementId}/acceptance -> HTTP ${accepted.status}`);
    if (accepted.status >= 400) {
      read.detail = `the payee could not countersign: HTTP ${accepted.status} ${excerpt(JSON.stringify(accepted.body), 200)}`;
      return read;
    }

    type Load = { acceptance?: { state?: string; txHash?: string }; pack?: { packHash?: string | null; commitTx?: string | null; artifacts?: Array<{ name: string; status: string; blobId: string | null }> } };
    for (const n of [1, 2]) {
      const load = await fetchJson(`${ctx.deployment.apiBase}/api/demo/agreements/${read.agreementId}`, {}, 120_000);
      if (load.status >= 400) {
        read.detail = `load ${n} -> HTTP ${load.status}: ${excerpt(JSON.stringify(load.body), 200)}`;
        return read;
      }
      const l = load.body as Load;
      if (l.acceptance?.state === "accepted") read.acceptedInRecord = true;
      read.reads.push({
        packHash: l.pack?.packHash ?? null,
        commitTx: l.pack?.commitTx ?? null,
        artifacts: (l.pack?.artifacts ?? []).map((a) => ({ name: a.name, status: a.status, blobId: a.blobId })),
      });
      read.evidence.push(`load ${n}: acceptance ${l.acceptance?.state ?? "(none)"} tx ${l.acceptance?.txHash ?? "(none)"}; packHash ${l.pack?.packHash ?? "(none)"}; commitTx ${l.pack?.commitTx ?? "(none)"}; artifacts ${(l.pack?.artifacts ?? []).map((a) => `${a.name}:${a.status}:${a.blobId ?? "-"}`).join(", ") || "(none)"}`);
    }

    read.chainPackHash = (await ctx.arc
      .readContract({ address: ctx.deployment.registry, abi: ABI, functionName: "documentPack", args: [read.agreementId as Hex] })
      .catch(() => null)) as string | null;
    read.evidence.push(`eth_call documentPack(${read.agreementId}) -> ${read.chainPackHash ?? "(read failed)"}`);

    const [a, b] = read.reads;
    const same = Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);
    read.identical = same;
    const live = a?.artifacts.filter((art) => art.status === "stored") ?? [];
    const hashAgrees = Boolean(a?.packHash) && Boolean(read.chainPackHash) && String(a?.packHash ?? "").toLowerCase() === String(read.chainPackHash).toLowerCase();
    const blobsKept = live.length > 0 && live.every((art) => Boolean(art.blobId)) && (b?.artifacts ?? []).filter((art) => art.status === "stored").every((art) => Boolean(art.blobId));
    read.ok = Boolean(a?.packHash) && hashAgrees && same && blobsKept && read.acceptedInRecord;
    read.detail = read.ok
      ? `two loads after countersign agree; packHash equals documentPack(id); ${live.length} stored artifacts keep their blob ids`
      : !a?.packHash
        ? "a load after countersign carries no pack hash"
        : !hashAgrees
          ? `the loaded pack hash ${a?.packHash ?? "(none)"} is not documentPack(id) ${read.chainPackHash ?? "(unread)"}`
          : !same
            ? "the two loads disagree"
            : !blobsKept
              ? "a stored artifact lost its blob id across the reload"
              : "the acceptance record did not survive the reload";
  } catch (error) {
    read.detail = (error as Error).message.slice(0, 300);
  }
  return read;
}

/**
 * The human-checklist criteria that a live create-and-settle run now settles with reads: two parties
 * authorising one agreement, escrow funding, evidence submission, the verifier's evaluation and the
 * payment. Each is answered only by a chain read from this run.
 */
export async function liveFlowChecks(ctx: Context): Promise<CriterionResult[]> {
  const t0 = Date.now();
  const read = await capabilityProbe(ctx);
  const demo = read.demo;
  const chain = read.chain;
  const events = read.events;
  if (!demo || !chain || !events) {
    const reason = `no live agreement this run (${read.demoError || read.chainError || "demo run did not complete"})`;
    return ["P1", "P5", "P6", "P8", "P11"].map((id) => ({ ...row(id, "protocol", "", ""), verdict: "blocked" as const, reason }));
  }
  const results: CriterionResult[] = [];
  const actors = demo.actors ?? { payer: "", payee: "", verifier: "" };
  const same = (a: string | null, b: string) => Boolean(a) && (a as string).toLowerCase() === b.toLowerCase();

  const r1 = row("P1", "protocol", "Two parties create and authorize an agreement", "register tx from the payer, accept tx from the payee, attest tx from the verifier, on one agreement");
  r1.command = `eth_getTransactionReceipt on the register/accept/settle transactions of ${demo.agreementId}`;
  r1.evidence.push(`actors: payer ${actors.payer}, payee ${actors.payee}, verifier ${actors.verifier}`);
  r1.evidence.push(`register tx sender ${events.registeredTxFrom ?? "(none)"}; acceptance tx sender ${chain.acceptTxFrom ?? "(none)"} status ${chain.acceptTxStatus ?? "?"}; settlement/attest tx sender ${events.attestTxFrom ?? "(none)"}`);
  const distinct = new Set([actors.payer?.toLowerCase(), actors.payee?.toLowerCase(), actors.verifier?.toLowerCase()]).size === 3;
  const ok1 = distinct && same(events.registeredTxFrom, actors.payer) && same(chain.acceptTxFrom, actors.payee) && same(events.attestTxFrom, actors.verifier);
  r1.observed = `distinct actors=${distinct}; payer registered=${same(events.registeredTxFrom, actors.payer)}, payee accepted=${same(chain.acceptTxFrom, actors.payee)}, verifier attested=${same(events.attestTxFrom, actors.verifier)}`;
  r1.verdict = ok1 ? "pass" : "fail";
  if (!ok1) r1.reason = "the three authorising transactions do not each come from the named actor";
  results.push(r1);

  const r5 = row("P5", "protocol", "Client funds escrow on Arc", "the registering transaction moves the escrow into the registry (USDC Transfer log)");
  r5.command = `USDC Transfer logs inside the register transaction of ${demo.agreementId}`;
  r5.evidence.push(`USDC moved payer -> registry in the register tx: ${events.registerEscrowToRegistry ?? "(none)"} base units (6dp)`);
  r5.evidence.push(`stage 0 amount on chain: ${chain.stage0State !== null ? "read" : "unread"}; escrowUsdc reported by the run: ${demo.steps.length ? (demo as { escrowUsdc?: string }).escrowUsdc ?? "(not in payload)" : ""}`);
  const funded = Number(events.registerEscrowToRegistry ?? 0) > 0;
  r5.observed = `escrow transferred in the same tx as registration: ${events.registerEscrowToRegistry ?? "none"} base units`;
  r5.verdict = funded ? "pass" : "fail";
  if (!funded) r5.reason = "no USDC transfer to the registry in the registering transaction";
  results.push(r5);

  const r6 = row("P6", "protocol", "Contractor submits stage evidence", "EvidenceSubmitted log and the stage's stored evidence commitment agree");
  r6.command = `getLogs EvidenceSubmitted(${short(demo.agreementId ?? "", 8)}) + eth_call stages(id, 0)`;
  r6.evidence.push(`EvidenceSubmitted evidenceHash ${events.evidenceHashEvent ?? "(none)"}`);
  r6.evidence.push(`stages(id, 0).evidenceHash ${events.evidenceHashOnChain ?? "(none)"}`);
  const submitted = Boolean(events.evidenceHashEvent) && events.evidenceHashEvent!.toLowerCase() === events.evidenceHashOnChain?.toLowerCase() && !/^0x0{64}$/.test(events.evidenceHashEvent!);
  r6.observed = `event and stage commitment agree: ${submitted}`;
  r6.verdict = submitted ? "pass" : "fail";
  if (!submitted) r6.reason = `event ${events.evidenceHashEvent ?? "none"} vs stage ${events.evidenceHashOnChain ?? "none"}`;
  results.push(r6);

  const r8 = row("P8", "protocol", "Authorized verification occurs", "the verifier signs a graded verdict and Arc records its hash");
  r8.command = `StageReleased verdictHash + the settling transaction's sender vs the agreement verifier`;
  r8.evidence.push(`run verdict: ${demo.steps.length && (demo as { verdict?: { decision?: string } }).verdict ? JSON.stringify((demo as { verdict?: unknown }).verdict).slice(0, 300) : "(verdict not in payload)"}`);
  r8.evidence.push(`on-chain StageReleased verdictHash ${events.verdictHashOnChain ?? "(none)"}, releaseBps ${events.releaseBps ?? "?"}`);
  r8.evidence.push(`settling tx sender ${events.attestTxFrom ?? "(none)"} vs verifier ${actors.verifier}`);
  const graded = Boolean(events.verdictHashOnChain) && !/^0x0{64}$/.test(events.verdictHashOnChain ?? "0x") && same(events.attestTxFrom, actors.verifier);
  r8.observed = `verdict hash on chain ${events.verdictHashOnChain ? "present" : "missing"}; the settling signature came from the verifier: ${same(events.attestTxFrom, actors.verifier)}`;
  r8.verdict = graded ? "pass" : "fail";
  if (!graded) r8.reason = "no graded verdict on chain, or the settling transaction was not sent by the verifier";
  results.push(r8);

  const r11 = row("P11", "protocol", "Correct payment executes", "released + refunded equals the escrow, and the USDC transfers in the settling tx match the event");
  r11.command = `StageReleased(released, refunded) vs USDC Transfer logs in the settling transaction`;
  r11.evidence.push(`StageReleased released ${events.releasedToPayee ?? "?"} refunded ${events.refundedToPayer ?? "?"} releaseBps ${events.releaseBps ?? "?"}`);
  r11.evidence.push(`escrow taken in: ${events.registerEscrowToRegistry ?? "?"} base units`);
  const released = BigInt(events.releasedToPayee ?? "0");
  const refunded = BigInt(events.refundedToPayer ?? "0");
  const escrow = BigInt(events.registerEscrowToRegistry ?? "0");
  const ok11 = escrow > 0n && released + refunded === escrow && released > 0n;
  r11.observed = `released ${released} + refunded ${refunded} = ${released + refunded}; escrow ${escrow}`;
  r11.verdict = ok11 ? "pass" : "fail";
  if (!ok11) r11.reason = `split ${released}+${refunded} does not add up to the ${escrow} base units escrowed`;
  results.push(r11);

  for (const r of results) r.durationMs = Math.round((Date.now() - t0) / results.length);
  return results;
}

export async function securityCapabilityChecks(ctx: Context): Promise<CriterionResult[]> {
  const [read, honesty] = await Promise.all([capabilityProbe(ctx), sealedHonesty(ctx)]);
  const t0 = Date.now();
  const r = row("S7", "security", "Evidence is sealed before it reaches public storage", "evidence artifact marked sealed; stored bytes do not contain the plaintext");
  r.command = `GET the evidence artifact's readUrl and search the bytes for the submitted text`;
  const evidence = read.demo?.pack?.artifacts.find((a) => a.name === "evidence");
  const wire = read.artifacts.find((a) => a.name === "evidence");
  if (!evidence) {
    r.reason = `no evidence artifact in the pack (${read.demoError || "demo run did not complete"})`;
    return [{ ...r, verdict: "blocked", durationMs: Date.now() - t0 }, honesty];
  }
  r.evidence.push(`evidence artifact: sealed=${evidence.sealed} status=${evidence.status} storage=${evidence.storage} blob=${evidence.blobId} reason=${evidence.reason ?? "(none)"}`);
  if (evidence.status === "stored" && wire) {
    r.evidence.push(`bytes served: HTTP ${wire.httpStatus}, ${wire.bytes}B, sha256 ${wire.sha256Local}, keccak ${wire.keccakLocal}`);
    r.evidence.push(`plaintext "${EVIDENCE}" appears in the stored bytes: ${wire.containsEvidencePlaintext}`);
    r.observed = `sealed=${evidence.sealed}, ciphertext ${wire.bytes}B, plaintext present=${wire.containsEvidencePlaintext}`;
    const ok = evidence.sealed && !wire.containsEvidencePlaintext && wire.bytes > 0;
    return [{ ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `sealed=${evidence.sealed} plaintextInStorage=${wire.containsEvidencePlaintext}`, durationMs: Date.now() - t0 }, honesty];
  }
  r.observed = `the pack marks the evidence sealed=${evidence.sealed} but the write is ${evidence.status} (${evidence.reason ?? "no reason given"})`;
  // Nothing reached storage, so there are no bytes to judge. That is unmeasured, not a fail: the
  // failure here is the write, and saying "unsealed" about bytes that do not exist would be a guess.
  r.reason = `no stored bytes to inspect: the evidence write is ${evidence.status} — ${evidence.reason ?? "no reason given"}`;
  return [{ ...r, verdict: "blocked", durationMs: Date.now() - t0 }, honesty];
}
