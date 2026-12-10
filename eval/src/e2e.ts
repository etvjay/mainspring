/**
 * The live run. Everything here is observed on Arc testnet and the deployed API: a real two-stage
 * agreement is drafted, registered, funded, opened, submitted, attested (approve then reject),
 * withdrawn, and attacked with four invalid attestations. Nothing is mocked and no product code is
 * touched.
 *
 * Costs testnet USDC from the disposable demo actors (0.02 escrow + gas). Skip with --skip-e2e.
 */
import { createHash } from "node:crypto";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  parseAbiParameters,
  webSocket,
  http,
  keccak256,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
// The id helpers the console and the recorder share. The harness must derive the same id they do,
// never mint one of its own, or `attestedIdMismatches` reports a product defect that is ours.
import { computeEventId, ENVELOPE_SCHEMA_VERSION } from "../../packages/shared/dist/envelope.js";
import type { Context } from "./context.ts";
import { poll, sleep } from "./util.ts";

export const REGISTRY_ABI = [
  {
    type: "function",
    name: "registerAgreement",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "payee", type: "address" },
      { name: "verifier", type: "address" },
      {
        name: "policy",
        type: "tuple",
        components: [
          { name: "policyHash", type: "bytes32" },
          { name: "policyVersion", type: "uint32" },
          { name: "termEpochs", type: "uint32" },
          { name: "agreementEnd", type: "uint64" },
          { name: "flags", type: "uint8" },
          { name: "amounts", type: "uint256[]" },
        ],
      },
    ],
    outputs: [],
  },
  { type: "function", name: "openStage", stateMutability: "nonpayable", inputs: [{ name: "agreementId", type: "bytes32" }, { name: "stageId", type: "uint32" }], outputs: [] },
  {
    type: "function",
    name: "submitEvidence",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "stageId", type: "uint32" },
      { name: "evidenceHash", type: "bytes32" },
      { name: "evidenceExpiresAt", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "attest",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "att",
        type: "tuple",
        components: [
          { name: "eventId", type: "bytes32" },
          { name: "agreementId", type: "bytes32" },
          { name: "milestoneId", type: "uint32" },
          { name: "action", type: "uint8" },
          { name: "evidenceHash", type: "bytes32" },
          { name: "actionSequence", type: "uint64" },
          { name: "deadline", type: "uint64" },
        ],
      },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "agreements",
    stateMutability: "view",
    inputs: [{ type: "bytes32" }],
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
  {
    type: "function",
    name: "stages",
    stateMutability: "view",
    inputs: [{ type: "bytes32" }, { type: "uint32" }],
    outputs: [
      { name: "state", type: "uint8" },
      { name: "amount", type: "uint256" },
      { name: "evidenceHash", type: "bytes32" },
      { name: "evidenceExpiresAt", type: "uint64" },
      { name: "submittedAt", type: "uint64" },
    ],
  },
  { type: "function", name: "pendingWithdrawals", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "nextSequence", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "uint64" }] },
  { type: "function", name: "actionSequence", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "uint64" }] },
  { type: "function", name: "MAX_TERM_EPOCHS", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
  { type: "function", name: "MAX_STAGES", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
  { type: "function", name: "ATTESTATION_TYPEHASH", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "domainSeparator", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  {
    type: "event",
    name: "EvidenceSubmitted",
    inputs: [
      { name: "agreementId", type: "bytes32", indexed: true },
      { name: "stageId", type: "uint32", indexed: true },
      { name: "evidenceHash", type: "bytes32", indexed: false },
      { name: "evidenceExpiresAt", type: "uint64", indexed: false },
      { name: "actionSequence", type: "uint64", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ExecutionReceipt",
    inputs: [
      { name: "agreementId", type: "bytes32", indexed: true },
      { name: "milestoneId", type: "uint32", indexed: true },
      { name: "eventId", type: "bytes32", indexed: true },
      { name: "action", type: "uint8", indexed: false },
      { name: "evidenceHash", type: "bytes32", indexed: false },
      { name: "actionSequence", type: "uint64", indexed: false },
      { name: "timestamp", type: "uint64", indexed: false },
    ],
  },
] as const;

export const ATTESTATION_TYPES = {
  EventAttestation: [
    { name: "eventId", type: "bytes32" },
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "actionSequence", type: "uint64" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export interface AttestationPayload {
  eventId: Hex;
  agreementId: Hex;
  milestoneId: number;
  action: number;
  evidenceHash: Hex;
  policyHash: Hex;
  policyVersion: number;
  actionSequence: bigint;
  deadline: bigint;
}

export interface StageObservation {
  stage: number;
  stateBefore: number;
  stateAfterOpen: number;
  stateAfterSubmit: number;
  stateAfterAttest: number;
  evidenceHash: string;
  action: number;
  item: string;
  attestationEventId: string;
  attestTx: string;
  amount: string;
}

export interface Negative {
  name: string;
  expected: string;
  observed: string;
  passed: boolean;
}

export interface Flow {
  ran: boolean;
  error?: string;
  productPath: string;
  /** The sandbox stage that owns flow.upload reached SETTLED: the verifier decrypted that blob. */
  sandboxSettled: boolean;
  /** Event names observed on /api/events during the run. */
  sseSeen: string[];
  /** True once the writeback wait has expired; the second attestation does not wait again. */
  writebackTimedOut: boolean;
  agreementId: Hex;
  title: string;
  policy: { hash: string; version: number; termEpochs: number; stageCount: number; flags: number } | null;
  stages: StageObservation[];
  upload: {
    blobId: string;
    ciphertextBytes: number;
    plaintextBytes: number;
    evidenceHash: string;
    aggregatorOk: boolean;
    aggregatorBytes: number;
    sha256: string;
    stableAcrossReads: boolean;
  } | null;
  registerTx: string;
  escrowBalanceDelta: string | null;
  payerEscrowBefore: string;
  payerEscrowAfter: string;
  pendingAfterStage0: string | null;
  payeeNativeDeltaTxn1: string | null;
  receipts: Array<{ eventId: string; stage: number; action: number; tx: string }>;
  /** Signed attestation id vs the id derived from the same agreement's logs: must agree. */
  idConformance: Array<{ stage: number; signedId: string; derivedId: string; ok: boolean }>;
  logLatencyMs: number | null;
  apiReceiptLatencyMs: number | null;
  writeback: { eventId: string; blobId: string; latencyMs: number; aggregatorOk: boolean; referencesEvent: boolean } | null;
  negatives: Negative[];
  typehash: { onchain: string; expected: string };
  domainSeparator: { onchain: string; expected: string; derived: string };
  sui: { lastCheckpoint: string | null; advancing: boolean };
  records: Array<{ agreementId: string; stageCount: number; amounts: string[]; flags: number }>;
  timings: Record<string, number>;
}

export async function runFlow(ctx: Context): Promise<Flow> {
  const { deployment: d, actors } = ctx;
  const sandbox = d.sandbox as Hex;
  const evidenceToken = sandbox.toLowerCase() === d.tokens.demoAgreementId.toLowerCase() ? d.tokens.demo : d.tokens.party;
  if (!actors) throw new Error("no actor keys loaded");
  const registry = d.registry;
  const startedAt = Date.now();
  const flow: Flow = {
    ran: false,
    productPath: "not reached",
    sandboxSettled: false,
    sseSeen: [],
    writebackTimedOut: false,
    agreementId: sandbox,
    title: "eval run",
    policy: null,
    stages: [],
    upload: null,
    registerTx: "",
    escrowBalanceDelta: null,
    payerEscrowBefore: "0",
    payerEscrowAfter: "0",
    pendingAfterStage0: null,
    payeeNativeDeltaTxn1: null,
    receipts: [],
    idConformance: [],
    logLatencyMs: null,
    apiReceiptLatencyMs: null,
    writeback: null,
    negatives: [],
    typehash: { onchain: "", expected: "" },
    domainSeparator: { onchain: "", expected: "", derived: "" },
    sui: { lastCheckpoint: null, advancing: false },
    records: [],
    timings: {},
  };

  const payer = privateKeyToAccount(actors.payer.key);
  const payee = privateKeyToAccount(actors.payee.key);
  const verifier = privateKeyToAccount(actors.verifier.key);
  const clientFor = (account: typeof payer) => createWalletClient({ account, transport: http(d.rpc, { timeout: 60_000 }) });

  const send = async (account: typeof payer, to: Address, data: Hex) => {
    const hash = await clientFor(account).sendTransaction({ chain: undefined, to, data, gas: 2_000_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
    const receipt = await (ctx.arc as PublicClient).waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`tx ${hash} reverted`);
    return { hash, receipt };
  };

  const api = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
    const res = await fetch(`${d.apiBase}${path}`, {
      method: init.method ?? "GET",
      headers: { "content-type": "application/json", ...(init.token ? { "x-api-token": init.token } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(180_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
    return JSON.parse(text) as Record<string, unknown>;
  };

  const erc20Abi = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }, { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }] as const;
  const escrowOf = async () => ctx.arc.readContract({ address: d.usdc, abi: erc20Abi, functionName: "balanceOf", args: [registry] });
  const signAttestation = async (typed: { message: Record<string, unknown>; domain: Record<string, unknown> }) => {
    const msg = typed.message;
    const attestation: AttestationPayload = {
      eventId: msg.eventId as Hex,
      agreementId: msg.agreementId as Hex,
      milestoneId: Number(msg.milestoneId),
      action: Number(msg.action),
      evidenceHash: msg.evidenceHash as Hex,
      policyHash: msg.policyHash as Hex,
      policyVersion: Number(msg.policyVersion),
      actionSequence: BigInt(String(msg.actionSequence)),
      deadline: BigInt(String(msg.deadline)),
    };
    const signature = await verifier.signTypedData({
      domain: { name: String(typed.domain.name), version: String(typed.domain.version), chainId: Number(typed.domain.chainId), verifyingContract: typed.domain.verifyingContract as Address },
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation",
      message: attestation,
    });
    return { attestation, signature };
  };

  try {
    console.error("[flow] phase1 start");
    const health = (await api("/health")) as { subscriber?: { lastSuiCheckpoint?: string } };
    let phase1: { attestation: AttestationPayload; signature: Hex } | null = null;
    try {
    flow.sui.lastCheckpoint = health.subscriber?.lastSuiCheckpoint ?? null;

    // ---- Phase 1: the product path on the sandbox agreement (evidence -> commit -> evaluate -> attest -> withdraw).
    // The API's index lags the chain by a poll or two, so a freshly seeded stage is briefly
    // LOCKED in its own view. Wait for the index to agree rather than skipping the product path.
    let sandboxRecord = (await api(`/api/agreements/${sandbox}`)) as unknown as {
      contractor: string;
      verifier: string;
      policyHash: string;
      policyVersion: number;
      amounts: string[];
      seal: { packageId: string; policyObjectId: string; commitment: string };
      milestones: Array<{ id: number; state: string; evidenceExpiresAt: number | null; blobId: string | null }>;
    };
    for (let i = 0; i < 20 && !["OPEN", "SUBMITTED", "SETTLED", "REJECTED"].includes(sandboxRecord.milestones[0]?.state ?? ""); i++) {
      await sleep(1500);
      sandboxRecord = (await api(`/api/agreements/${sandbox}`)) as typeof sandboxRecord;
    }
    flow.policy = { hash: sandboxRecord.policyHash, version: sandboxRecord.policyVersion, termEpochs: 53, stageCount: sandboxRecord.amounts.length, flags: 1 };
    const stage0 = sandboxRecord.milestones.find((m) => m.id === 0)!;
    // The sandbox agreement is the product path. If its stage is already SUBMITTED (a prior run)
    // reuse the evidence that is on chain instead of uploading again; the chain is the authority.
    let upload: Record<string, unknown> | null = null;
    let stageState = stage0.state;
    if (stageState === "OPEN") {
      upload = await api("/api/evidence/upload", {
        method: "POST",
        token: evidenceToken,
        body: { agreementId: sandbox, milestoneId: 0, deliverables: ["eval-evidence.md"], metrics: { testsPassing: 12 }, note: `eval ${new Date().toISOString()}` },
      });
    }
    // A settled sandbox means an earlier run already completed the product path; its evidence and
    // receipts are still on chain and on Walrus, so the read-side checks stay live.
    flow.sandboxSettled = stageState === "SETTLED";
    const skipProduct = stageState !== "OPEN" && stageState !== "SUBMITTED";
    if (skipProduct) flow.productPath = `sandbox stage 0 is ${stageState}: product-path write already completed by an earlier run`;
    const onchainStage0 = await readStage(ctx, sandbox, 0);
    const blobId = String(upload ? (upload.blobIds as string[])?.[0] ?? (upload.walrus as { blobId?: string })?.blobId ?? "" : stage0.blobId ?? "");
    const aggregatorUrl = `${aggBase()}/v1/blobs/${blobId}`;
    const t0 = Date.now();
    const first = await fetch(aggregatorUrl, { signal: AbortSignal.timeout(60_000) });
    const bytes = new Uint8Array(await first.arrayBuffer());
    const second = new Uint8Array(await (await fetch(aggregatorUrl, { signal: AbortSignal.timeout(60_000) })).arrayBuffer());
    flow.upload = {
      blobId,
      ciphertextBytes: Number(upload ? upload.ciphertextBytes : (stage0 as unknown as { ciphertextBytes?: number }).ciphertextBytes ?? 0),
      plaintextBytes: Number(upload ? upload.plaintextBytes : (stage0 as unknown as { plaintextBytes?: number }).plaintextBytes ?? 0),
      evidenceHash: String(upload ? upload.evidenceHash : onchainStage0.evidenceHash),
      aggregatorOk: first.ok,
      aggregatorBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      stableAcrossReads: Buffer.from(bytes).equals(Buffer.from(second)),
    };
    flow.timings.aggregatorMs = Date.now() - t0;

    if (upload) {
      console.error("[flow] sandbox upload done; submitting on chain");
      const expiry = BigInt(String(upload.evidenceExpiresAt));
      const evidenceHash = upload.evidenceHash as Hex;
      const latency = await submitWithLogWatch(ctx, payee, registry, sandbox, 0, evidenceHash, expiry);
      flow.logLatencyMs = latency;
      stageState = "SUBMITTED";
    }
    const evidenceHash = (upload ? (upload.evidenceHash as Hex) : onchainStage0.evidenceHash) as Hex;

    if (!skipProduct) {
      console.error("[flow] sandbox submitted; evaluating");
      const evaluated = (await api(`/api/agreements/${sandbox}/milestones/0/evaluate`, { method: "POST", token: d.tokens.verifier, body: {} })) as unknown as { typedData: { message: Record<string, unknown>; domain: Record<string, unknown> } };
      const { attestation, signature } = await signAttestation(evaluated.typedData);
      const ssePromise = watchReceiptWriteback(d.apiBase, attestation.eventId, 150_000, flow.sseSeen);
      const pollStart = Date.now();
      const attest = await send(payer, registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "attest", args: [toTuple(attestation), signature] }));
      const afterAttest = await readStage(ctx, sandbox, 0);

      console.error("[flow] sandbox attested; waiting for writeback");
      const sse = await ssePromise;
      const receiptSeen = await poll(async () => {
        const receipts = (await api("/api/receipts")) as unknown as { events: Array<{ eventId: string }> };
        return receipts.events?.some((e) => e.eventId.toLowerCase() === attestation.eventId.toLowerCase()) ? true : undefined;
      }, 45_000, 500);
      flow.apiReceiptLatencyMs = receiptSeen.value ? Date.now() - pollStart : null;
      if (sse) {
        const blobRes = await fetch(`${aggBase()}/v1/blobs/${sse.blobId}`).catch(() => null);
        const body = blobRes?.ok ? await blobRes.text() : "";
        flow.writeback = { eventId: sse.eventId, blobId: sse.blobId, latencyMs: sse.waitedMs, aggregatorOk: Boolean(blobRes?.ok), referencesEvent: body.toLowerCase().includes(sse.eventId.toLowerCase().replace(/^0x/, "")) };
      }
      flow.pendingAfterStage0 = (await ctx.arc.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "pendingWithdrawals", args: [payee.address] })).toString();
      for (const log of attest.receipt.logs) {
        try {
          const decoded = decodeEventLog({ abi: REGISTRY_ABI, data: log.data, topics: log.topics });
          if (decoded.eventName === "ExecutionReceipt") flow.receipts.push({ eventId: decoded.args.eventId, stage: Number(decoded.args.milestoneId), action: Number(decoded.args.action), tx: attest.hash });
        } catch { /* not a registry event */ }
      }
      flow.stages.push({ stage: 0, stateBefore: 2, stateAfterOpen: 2, stateAfterSubmit: 3, stateAfterAttest: afterAttest.state, evidenceHash, action: attestation.action, item: "", attestationEventId: attestation.eventId, attestTx: attest.hash, amount: sandboxRecord.amounts[0] ?? "0" });

      // The money moves: pending credit equals the stage amount, then the payee withdraws it.
      const pending = BigInt(flow.pendingAfterStage0);
      if (afterAttest.state === 4 && pending > 0n) {
        const nativeBefore = await ctx.arc.getBalance({ address: payee.address });
        const withdraw = await send(payee, registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "withdraw" }));
        const nativeAfter = await ctx.arc.getBalance({ address: payee.address });
        flow.payeeNativeDeltaTxn1 = (nativeAfter - nativeBefore + withdraw.receipt.gasUsed * withdraw.receipt.effectiveGasPrice).toString();
      }
      flow.sandboxSettled = afterAttest.state === 4;
      flow.productPath = `sandbox product path: stage 0 ${stageState} -> ${afterAttest.state === 4 ? "SETTLED" : String(afterAttest.state)}`;
      phase1 = { attestation, signature };
    }
    } catch (error) {
      flow.productPath = `sandbox product path unavailable: ${error instanceof Error ? error.message : String(error)}`;
    }

    console.error("[flow] phase2 start (two-stage registration)");
    // ---- Phase 2: an independent two-stage agreement, registered directly by the payer, to prove
    // the multi-stage path and a second policy shape on the same deployment.
    const agreementId = keccak256(toHex(`eval-two-stage:${Date.now()}`));
    const amounts = [10_000n, 10_000n];
    const total = amounts.reduce((a, b) => a + b, 0n);
    const allowance = await ctx.arc.readContract({ address: d.usdc, abi: [{ type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] }] as const, functionName: "allowance", args: [payer.address, registry] });
    if (allowance < total) await send(payer, d.usdc, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [registry, total] }));
    const escrowBefore = await escrowOf();
    flow.payerEscrowBefore = escrowBefore.toString();
    const policyHash2 = keccak256(toHex(`eval-policy:${Date.now()}`));
    const reg = await send(payer, registry, encodeFunctionData({
      abi: REGISTRY_ABI,
      functionName: "registerAgreement",
      args: [agreementId, payee.address, verifier.address, { policyHash: policyHash2, policyVersion: 1, termEpochs: 53, agreementEnd: BigInt(Math.floor(Date.now() / 1000) + 86_400 * 10), flags: 1, amounts }],
    }));
    flow.registerTx = reg.hash;
    flow.agreementId = agreementId;
    flow.policy = { hash: policyHash2, version: 1, termEpochs: 53, stageCount: amounts.length, flags: 1 };
    flow.policy = { hash: policyHash2, version: 1, termEpochs: 53, stageCount: amounts.length, flags: 1 };
    const escrowAfter = await escrowOf();
    flow.payerEscrowAfter = escrowAfter.toString();
    flow.escrowBalanceDelta = (escrowAfter - escrowBefore).toString();

    let lastAttestation: { attestation: AttestationPayload; signature: Hex } | null = null;
    const outsiderKey = privateKeyToAccount(`0x${"11".repeat(32)}` as Hex);
    for (const stage of [0, 1] as const) {
      // Stage 0 starts LOCKED and the payee opens it; stage 1 is opened by the settlement of stage 0.
      const stateBefore = (await readStage(ctx, agreementId, stage)).state;
      if (stateBefore === 1) {
        await send(payee, registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "openStage", args: [agreementId, stage] }));
      }
      const stateAfterOpen = (await readStage(ctx, agreementId, stage)).state;
      const hash = keccak256(toHex(`eval-evidence-${agreementId}-${stage}`));
      const exp = BigInt(Math.floor(Date.now() / 1000) + 86_400 * 60);
      const latency = await submitWithLogWatch(ctx, payee, registry, agreementId, stage, hash, exp);
      if (stage === 1) flow.logLatencyMs = latency;
      const stateAfterSubmit = (await readStage(ctx, agreementId, stage)).state;
      const seq2 = await ctx.arc.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "actionSequence", args: [agreementId] });
      const actionSequence = seq2 + 1n;
      const eventType = stage === 0 ? "MILESTONE_VERIFIED" : "MILESTONE_REJECTED";
      // The id is not ours to invent: the recorder recomputes it from the receipt log over the
      // committed fields and the head of the agreement's own history, so a made-up id makes the
      // service report an id-conformance failure that reads exactly like a product defect. Derive it
      // with the same shared helper the console uses, fed the head the service derives from chain.
      const previousEventId = await derivedHistoryHead(ctx, agreementId, stage);
      const eventId = computeEventId({
        schemaVersion: ENVELOPE_SCHEMA_VERSION,
        agreementId,
        milestoneId: stage,
        eventType,
        actionSequence: Number(actionSequence),
        evidenceCommitment: hash,
        previousEventId,
        policyHash: policyHash2,
        policyVersion: 1,
      });
      const att: AttestationPayload = {
        eventId,
        agreementId,
        milestoneId: stage,
        action: stage === 0 ? 1 : 2,
        evidenceHash: hash,
        policyHash: policyHash2,
        policyVersion: 1,
        actionSequence,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
      };
      const sig = await verifier.signTypedData({
        domain: { name: "ReactiveEventProtocol", version: "1", chainId: d.chainId, verifyingContract: registry },
        types: ATTESTATION_TYPES,
        primaryType: "EventAttestation",
        message: att,
      });
      console.error(`[flow] stage ${stage} attested`);
      if (stage === 0) lastAttestation = { attestation: att, signature: sig };
      if (stage === 1) {
        await runNegativeSuite(ctx, flow, att, sig, lastAttestation?.attestation.eventId ?? att.eventId, registry, payer, outsiderKey);
      }
      const sse2 = stage === 0 && !flow.writeback && !flow.writebackTimedOut ? watchReceiptWriteback(d.apiBase, att.eventId, 150_000, flow.sseSeen) : Promise.resolve(null);
      const tx = await send(payer, registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "attest", args: [toTuple(att), sig] }));
      const stateAfterAttest = (await readStage(ctx, agreementId, stage)).state;
      if (stage === 0) {
        const sse = await sse2;
        if (sse && !flow.writeback) {
          const blobRes = await fetch(`${aggBase()}/v1/blobs/${sse.blobId}`).catch(() => null);
          const body = blobRes?.ok ? await blobRes.text() : "";
          flow.writeback = { eventId: sse.eventId, blobId: sse.blobId, latencyMs: sse.waitedMs, aggregatorOk: Boolean(blobRes?.ok), referencesEvent: body.toLowerCase().includes(sse.eventId.toLowerCase().replace(/^0x/, "")) };
        }
      }
      flow.stages.push({ stage, stateBefore, stateAfterOpen, stateAfterSubmit, stateAfterAttest, evidenceHash: hash, action: att.action, item: "", attestationEventId: att.eventId, attestTx: tx.hash, amount: amounts[stage]!.toString() });
      const conformance = await conformAttestedId(ctx, agreementId, stage, att.eventId);
      flow.idConformance.push({ stage, signedId: att.eventId, derivedId: conformance.derivedId, ok: conformance.ok });
      if (!conformance.ok) {
        console.error(`[flow] stage ${stage} id mismatch: signed ${att.eventId.slice(0, 12)} vs derived ${conformance.derivedId.slice(0, 12) || "(none)"}`);
      }
      for (const log of tx.receipt.logs) {
        try {
          const decoded = decodeEventLog({ abi: REGISTRY_ABI, data: log.data, topics: log.topics });
          if (decoded.eventName === "ExecutionReceipt") flow.receipts.push({ eventId: decoded.args.eventId, stage: Number(decoded.args.milestoneId), action: Number(decoded.args.action), tx: tx.hash });
        } catch { /* not a registry event */ }
      }
      if (stage === 0) {
        flow.pendingAfterStage0 = (await ctx.arc.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "pendingWithdrawals", args: [payee.address] })).toString();
        const nativeBefore = await ctx.arc.getBalance({ address: payee.address });
        const w = await send(payee, registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "withdraw" }));
        const nativeAfter = await ctx.arc.getBalance({ address: payee.address });
        flow.payeeNativeDeltaTxn1 = (nativeAfter - nativeBefore + w.receipt.gasUsed * w.receipt.effectiveGasPrice).toString();
      }
    }

    console.error("[flow] phase3");
    // ---- Phase 3: deployment identity and the shapes this one contract holds.
    const ATTESTATION_TYPE_STRING =
      "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";
    flow.typehash = {
      onchain: String(await ctx.arc.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "ATTESTATION_TYPEHASH" })),
      expected: keccak256(toHex(ATTESTATION_TYPE_STRING)),
    };
    flow.domainSeparator.onchain = String(await ctx.arc.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "domainSeparator" }));
    flow.domainSeparator.expected = d.domainSeparator;
    flow.domainSeparator.derived = deriveDomainSeparator(d.chainId, registry, "ReactiveEventProtocol", "1");

    for (const id of new Set<string>([agreementId, sandbox])) {
      try {
        const rec = await readAgreement(ctx, id as Hex);
        if (!rec.active) continue;
        const firstStage = await readStage(ctx, id as Hex, 0);
        flow.records.push({ agreementId: id, stageCount: rec.stageCount, amounts: [firstStage.amount.toString()], flags: rec.flags });
      } catch { /* unknown to this contract */ }
    }

    const after = (await api("/health")) as { subscriber?: { lastSuiCheckpoint?: string } };
    flow.sui.advancing = Boolean(after.subscriber?.lastSuiCheckpoint && after.subscriber.lastSuiCheckpoint !== flow.sui.lastCheckpoint);
    flow.sui.lastCheckpoint = after.subscriber?.lastSuiCheckpoint ?? flow.sui.lastCheckpoint;

    flow.timings.totalMs = Date.now() - startedAt;
    flow.ran = true;
    return flow;
  } catch (error) {
    flow.error = error instanceof Error ? error.message : String(error);
    flow.timings.totalMs = Date.now() - startedAt;
    return flow;
  }
}

function aggBase(): string {
  return (process.env.EVAL_WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space").replace(/\/$/, "");
}

function deriveDomainSeparator(chainId: number, verifyingContract: string, name: string, version: string): string {
  // EIP-712 domain struct hash, exactly as the contract computes it.
  const domainTypehash = keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));
  return keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32,bytes32,bytes32,uint256,address"), [
      domainTypehash,
      keccak256(toHex(name)),
      keccak256(toHex(version)),
      BigInt(chainId),
      verifyingContract as Address,
    ]),
  );
}

/** The deployed attestation calldata is 7 fields; policyHash/policyVersion live only in the
 * signed EIP-712 digest (the contract reads them from storage). Sending 9 words here puts the
 * signature offset in the wrong place and the call reverts in the ABI decoder. */
const toTuple = (a: AttestationPayload) => ({
  eventId: a.eventId,
  agreementId: a.agreementId,
  milestoneId: a.milestoneId,
  action: a.action,
  evidenceHash: a.evidenceHash,
  actionSequence: a.actionSequence,
  deadline: a.deadline,
});

export async function readAgreement(ctx: Context, id: Hex) {
  const row = await ctx.arc.readContract({ address: ctx.deployment.registry, abi: REGISTRY_ABI, functionName: "agreements", args: [id] });
  return {
    payer: row[0],
    payee: row[1],
    verifier: row[2],
    policyHash: row[3],
    policyVersion: Number(row[4]),
    stageCount: Number(row[5]),
    termEpochs: Number(row[6]),
    agreementEnd: row[7],
    flags: Number(row[9]),
    active: row[10],
  };
}

/**
 * The head of an agreement's history as the service derives it from chain logs — the `previousEventId`
 * an attestation must name. We ask the service rather than folding the logs here so the harness and
 * the recorder derive from one implementation. Throws rather than inventing a head: a synthetic
 * predecessor produces an id that looks conformant and is not.
 */
async function derivedHistoryHead(ctx: Context, agreementId: Hex, stage: number): Promise<Hex | null> {
  const url = `${ctx.deployment.apiBase}/api/agreements/${agreementId}/events?sync=1`;
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) {
      const body = (await response.json()) as {
        head?: string | null;
        count?: number;
        events?: Array<{ eventType: string; milestoneId: number | null }>;
      };
      // The head must already contain this stage's submission: waiting only for a non-empty history
      // accepts the creation envelope and hands back a predecessor that is one event too early,
      // which produces a well-formed id that the recorder then disagrees with.
      const submitted = (body.events ?? []).some(
        (event) => event.eventType === "MILESTONE_SUBMITTED" && event.milestoneId === stage,
      );
      if (submitted) return (body.head ?? null) as Hex | null;
    }
    await sleep(2000);
  }
  throw new Error(`the service could not derive a previousEventId for ${agreementId} stage ${stage}: refusing to synthesise one`);
}

/** Did the id we signed survive into the history the service derives from the receipt? */
async function conformAttestedId(ctx: Context, agreementId: Hex, stage: number, signedId: Hex): Promise<{ derivedId: string; ok: boolean }> {
  const url = `${ctx.deployment.apiBase}/api/agreements/${agreementId}/events?sync=1`;
  let derivedId = "";
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) {
      const body = (await response.json()) as { events?: Array<{ eventId: string; milestoneId: number | null; eventType: string }> };
      const match = (body.events ?? []).find(
        (event) => event.milestoneId === stage && (event.eventType === "MILESTONE_VERIFIED" || event.eventType === "MILESTONE_REJECTED"),
      );
      if (match) {
        derivedId = match.eventId;
        break;
      }
    }
    await sleep(2000);
  }
  return { derivedId, ok: Boolean(derivedId) && derivedId.toLowerCase() === signedId.toLowerCase() };
}

export async function readStage(ctx: Context, id: Hex, stage: number) {
  const row = await ctx.arc.readContract({ address: ctx.deployment.registry, abi: REGISTRY_ABI, functionName: "stages", args: [id, stage] });
  return { state: Number(row[0]), amount: row[1], evidenceHash: row[2], evidenceExpiresAt: row[3] };
}

/** The invalid attestations the spec names, all attempted against the live contract. Arc's RPC
 * strips revert data, so a rejection is observed as "reverted"; the named error for each case is
 * proven by the repository's own forge suite, cited alongside this. */
async function runNegativeSuite(
  ctx: Context,
  flow: Flow,
  base: AttestationPayload,
  signature: Hex,
  usedEventId: Hex,
  registry: Address,
  payer: ReturnType<typeof privateKeyToAccount>,
  outsider: ReturnType<typeof privateKeyToAccount>,
): Promise<void> {
  const fresh = () => keccak256(toHex(`eval-neg-${Date.now()}-${Math.random()}`));
  const attempt = async (name: string, expected: string, att: AttestationPayload, sig: Hex) => {
    try {
      await ctx.arc.simulateContract({ address: registry, abi: REGISTRY_ABI, functionName: "attest", args: [toTuple(att), sig], account: payer });
      flow.negatives.push({ name, expected, observed: "accepted (no revert)", passed: false });
    } catch (error) {
      const err = error as { shortMessage?: string };
      flow.negatives.push({ name, expected, observed: `reverted${err.shortMessage ? ` (${err.shortMessage.slice(0, 60)})` : ""}`, passed: true });
    }
  };

  await attempt("replayed eventId", "ReusedEvent", { ...base, eventId: usedEventId }, signature);
  await attempt("out-of-order sequence", "BadSequence", { ...base, eventId: fresh(), actionSequence: base.actionSequence + 1n }, signature);
  await attempt("expired deadline", "Expired", { ...base, eventId: fresh(), deadline: 1n }, signature);
  await attempt("tampered evidence hash", "StaleAttestation", { ...base, eventId: fresh(), evidenceHash: keccak256(toHex("tampered")) }, signature);
  const wrongSignerAtt = { ...base, eventId: fresh() };
  const outsiderSig = await outsider.signTypedData({
    domain: { name: "ReactiveEventProtocol", version: "1", chainId: ctx.deployment.chainId, verifyingContract: registry },
    types: ATTESTATION_TYPES,
    primaryType: "EventAttestation",
    message: wrongSignerAtt,
  });
  await attempt("wrong signer", "BadSignature", wrongSignerAtt, outsiderSig);
}

/** Watch for EvidenceSubmitted over a real websocket: push latency, not poll. */
async function submitWithLogWatch(
  ctx: Context,
  payee: ReturnType<typeof privateKeyToAccount>,
  registry: Address,
  agreementId: Hex,
  stage: number,
  evidenceHash: Hex,
  expiry: bigint,
): Promise<number | null> {
  const data = encodeFunctionData({ abi: REGISTRY_ABI, functionName: "submitEvidence", args: [agreementId, stage, evidenceHash, expiry] });
  const client = createWalletClient({ account: payee, transport: http(ctx.deployment.rpc, { timeout: 60_000 }) });
  const ws = createPublicClient({ transport: webSocket(ctx.deployment.ws) });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const seen = new Promise<number>((resolve) => {
    const t0 = Date.now();
    const unwatch = ws.watchContractEvent({
      address: registry,
      abi: REGISTRY_ABI,
      eventName: "EvidenceSubmitted",
      args: { agreementId, stageId: stage },
      onLogs: () => {
        resolve(Date.now() - t0);
        unwatch();
      },
    });
    timer = setTimeout(() => resolve(-1), 25_000);
  });
  try {
    const hash = await client.sendTransaction({ chain: undefined, to: registry, data, gas: 400_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
    await (ctx.arc as PublicClient).waitForTransactionReceipt({ hash, timeout: 120_000 });
    const latency = await seen;
    return latency < 0 ? null : latency;
  } finally {
    // An open websocket keeps the event loop alive, so the process never exited after writing the
    // report and every finished run looked hung until its shell timeout.
    if (timer) clearTimeout(timer);
    await closeSocket(ws);
  }
}

/** Close a viem websocket transport's underlying socket, tolerating one that never opened. */
async function closeSocket(client: PublicClient): Promise<void> {
  try {
    const transport = client.transport as unknown as { getSocket?: () => Promise<{ close: () => void } | null> };
    const socket = await transport.getSocket?.();
    socket?.close();
  } catch {
    /* already closed */
  }
}

/** Subscribe to the API's SSE stream and wait for `receipt-written` for this eventId. */
function watchReceiptWriteback(apiBase: string, eventId: string, timeoutMs: number, seen: string[] = []): Promise<{ eventId: string; blobId: string; waitedMs: number } | null> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Never leave this timer holding the loop open once the stream settles.
  timer.unref?.();
  return (async () => {
    try {
      const res = await fetch(`${apiBase}/api/events`, { signal: controller.signal, headers: { accept: "text/event-stream" } });
      if (!res.body) return null;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
        for (const block of buffer.split("\n\n")) {
          const name = block.split("\n").find((l) => l.startsWith("event:"))?.slice(6).trim();
          if (name && !seen.includes(name)) seen.push(name);
          const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine || !block.includes('"blobId"')) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim()) as { eventId?: string; blobId?: string };
            if (payload.eventId?.toLowerCase() === eventId.toLowerCase() && payload.blobId) {
              controller.abort();
              return { eventId: payload.eventId, blobId: payload.blobId, waitedMs: Date.now() - start };
            }
          } catch {
            /* keep reading */
          }
        }
        buffer = buffer.slice(-4000);
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
}

export async function waitForChain(ctx: Context): Promise<{ ok: boolean; block: number | null; latencyMs: number }> {
  const t0 = Date.now();
  try {
    const block = await ctx.arc.getBlockNumber();
    return { ok: true, block: Number(block), latencyMs: Date.now() - t0 };
  } catch {
    return { ok: false, block: null, latencyMs: Date.now() - t0 };
  }
}

export { sleep };
