/**
 * The in-app demo runner: clause + evidence in, a real settlement on Arc testnet out, with a step
 * trace the web player reads as its script.
 *
 * Every transaction below is signed by a server-held demo key and lands on the chain. Nothing is
 * simulated, with one deliberate exception that is reported rather than hidden: the Walrus content
 * leg is not called (testnet writes are down), so the evidence travels inline and its step is
 * marked `pending`. The evidence commitment on Arc is still real: keccak256 of the evidence text.
 *
 * ## The signing split (the one detail that has broken this twice)
 *
 * `attestGraded` takes a **nine-field** tuple — no policyHash, no policyVersion; the contract fills
 * those from storage. The verifier signs the **eleven-field** `GradedEventAttestation`, which does
 * include them. The digest is computed over the eleven fields; the call carries nine. Sending the
 * same shape to both reverts (or, worse, recovers another signer).
 */
import { randomBytes } from "node:crypto";
import { ATTESTATION_TYPES, eip712Domain } from "@mainspring/shared";
import { encodeAbiParameters, formatUnits, hashTypedData, keccak256, parseUnits, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ChainLog } from "../events/envelope-history.ts";
import { deriveAttestationEventId, deriveHistory, headOf } from "../events/envelope-history.ts";
import { PACK_ARTIFACTS, PACK_VERSION, type PackArtifact, buildDocumentPack, packDocuments } from "../evidence/pack.ts";
import { assertUnixSeconds } from "../evidence/retention.ts";
import { assertEscrowAllowed } from "../guards.ts";
import {
  type AdjudicateInput,
  type Adjudication,
  GRADED_ATTESTATION_TYPEHASH,
  GRADED_ATTESTATION_TYPES,
} from "../juror/index.ts";

/** Arc testnet. The runner refuses anything else, including Arc mainnet. */
export const DEMO_CHAIN_ID = 5042002;

/** What one run may escrow, in USDC base units. The default preset is 0.02. */
export const DEMO_MAX_ESCROW_UNITS = 50_000n;
export const DEMO_DEFAULT_AMOUNT = "0.02";

const DISPUTE_TAIL_SECONDS = 30 * 24 * 60 * 60;
const AGREEMENT_TERM_SECONDS = 24 * 60 * 60;
const DEADLINE_SECONDS = 60 * 60;
const TERM_EPOCHS = 2;
const MAX_CONCURRENT_RUNS = 2;

export type DemoStepId = "register" | "pack" | "accept" | "open" | "submit" | "store" | "verdict" | "sign" | "settle";

/**
 * The payee's countersignature, as the record holds it.
 *
 * `enforced` is a fact about the registry this run talks to, not about the source: a registry
 * deployed before countersigning has no `acceptAgreement`, so a run against it reports
 * `state: "unavailable"` rather than claiming a signature that never landed.
 */
export interface AcceptanceRecord {
  state: "pending" | "accepted" | "declined" | "unavailable";
  enforced: boolean;
  /** The address whose signature counts. The contract checks it against the agreement's payee. */
  signer: `0x${string}`;
  /** The hash the payee signs: the policy hash the payer registered, read back from the chain. */
  termsHash: `0x${string}`;
  at: string | null;
  txHash: `0x${string}` | null;
  reason?: string;
}

/** One artifact of the document pack, as this service managed to store it. */
/**
 * The pack a resumed run continues from: the record this service kept, restored whole — the committed
 * hash, its transaction and every artifact with its blob id, storage and read url.
 *
 * A record that does not carry the pack says so. It must never answer with zeros: a zero hash reads as
 * "committed to nothing" on a run whose commitment is already on chain.
 */
function resumePack(kept: DocumentPackStatus | undefined): DocumentPackStatus {
  if (!kept) {
    return {
      version: PACK_VERSION,
      packHash: null,
      reason:
        "this service did not keep the pack for that run, so the pack hash is unknown here; the commitment is on Arc in the DocumentPackCommitted event",
      committed: false,
      commitTx: null,
      commitReason: null,
      artifacts: [],
    };
  }
  return {
    ...kept,
    reason: kept.packHash ? null : (kept.reason ?? "the recorded run did not carry a pack hash"),
    artifacts: kept.artifacts.map((artifact) => ({ ...artifact })),
  };
}

/** An artifact the pack publishes later, with the evidence, rather than in this step. */
const DEFERRED_TO_EVIDENCE = "stored with the evidence submission";

/**
 * The storage entries of `pending`, taken from the pack itself: an artifact that is not stored is a
 * pending storage step with its own reason, and one that is stored is nothing at all. A fixed sentence
 * here would claim a storage outage whether or not one happened.
 */
function pendingStorage(status: DocumentPackStatus): Array<{ step: DemoStepId; reason: string }> {
  return status.artifacts
    .filter((artifact) => artifact.status !== "stored" && artifact.reason !== DEFERRED_TO_EVIDENCE)
    .map((artifact) => ({
      step: "store" as DemoStepId,
      reason: `${artifact.name}: ${artifact.reason ?? "no reason reported"}`,
    }));
}

export interface PackArtifactStatus {
  name: PackArtifact;
  hash: `0x${string}`;
  status: "stored" | "pending";
  via: string | null;
  blobId: string | null;
  /**
   * Where the bytes actually are: `walrus-mainnet` / `walrus-testnet` for a bare Walrus blob, or
   * `morse-<network>` when Morse published them into a publication. Null until a write lands.
   */
  storage: string | null;
  /** The aggregator URL that serves `blobId` back, as written. Null until a write lands. */
  readUrl: string | null;
  /** True when the bytes are encrypted under the agreement's Seal policy. */
  /**
   * True only when the bytes that were written came out of `seal.encrypt` in the same call and differ
   * from the plaintext. A sealed artifact is the one claim here that has to be read from the bytes, so
   * it is derived from what the writer reports and cross-checked against the stored length.
   */
  sealed: boolean;
  /** True when the artifact's plaintext is not meant to be public: a requirement, not a fact. */
  sealRequired: boolean;
  /** Why `sealed` is false when sealing was required. Null when it is false and never required. */
  sealReason: string | null;
  reason: string | null;
}

/** The pack, its chain commitment, and exactly which artifacts are pinned. */
export interface DocumentPackStatus {
  version: number;
  /** The committed pack hash, or `null` when the record does not carry it — never a zero hash. */
  packHash: `0x${string}` | null;
  /** Why `packHash` is unknown, when it is. Null when the hash is known. */
  reason: string | null;
  committed: boolean;
  commitTx: `0x${string}` | null;
  commitReason: string | null;
  artifacts: PackArtifactStatus[];
}

/** One entry in the agreement's change log: what happened, by whom, and the transaction that proves it. */
export interface TimelineEntry {
  at: string;
  actor: "payer" | "payee" | "verifier" | "juror" | "arc" | "service";
  action: string;
  detail: string;
  txHash?: `0x${string}`;
}

export interface DemoStep {
  step: DemoStepId;
  actor: "payer" | "payee" | "juror" | "verifier" | "walrus" | "arc";
  status: "done" | "pending";
  title: string;
  detail: string;
  txHash?: `0x${string}`;
  data?: Record<string, unknown>;
}

export interface DemoRunResult {
  ok: true;
  runId: string;
  chainId: number;
  registry: `0x${string}`;
  explorer: string;
  agreementId: `0x${string}`;
  actors: { payer: `0x${string}`; payee: `0x${string}`; verifier: `0x${string}` };
  clause: string;
  /** The evidence this run submitted, so a two-phase run can be completed without re-sending it. */
  evidence: string;
  /** The terms hash the payee signs; equal to `policyHash`. */
  termsHash: `0x${string}`;
  acceptance: AcceptanceRecord;
  /** True when the run stopped after registration and is waiting on the payee. */
  awaitingAcceptance: boolean;
  /**
   * True when the payee has signed but is not the demo party: the next action is theirs, and this
   * service holds no key that may take it.
   */
  awaitingPayeeAction: boolean;
  /** The document pack: clause, compiled policy and evidence, with its chain commitment. */
  pack: DocumentPackStatus;
  /** The agreement's change log, in the order it happened. */
  timeline: TimelineEntry[];
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number;
  escrowUsdc: string;
  releaseBps: number;
  split: { releasedUsdc: string; refundedUsdc: string };
  /** Null until the juror has graded: an agreement awaiting its counterparty has no verdict. */
  verdict: {
    decision: string;
    releaseBps: number;
    rationale: string;
    citations: Array<{ ref: string; excerpt: string }>;
    confidence: number;
    model: string;
    promptVersion: string;
  } | null;
  verdictHash: `0x${string}` | null;
  eventId: `0x${string}` | null;
  settled: boolean;
  steps: DemoStep[];
  pending: Array<{ step: DemoStepId; reason: string }>;
  durationMs: number;
}

export interface DemoRunInput {
  clause: string;
  evidence: string;
  releaseAmountUsdc?: number;
  /**
   * The counterparty the agreement names. Defaults to the demo party's funded payee. When it is a
   * different address, only that address can countersign and only it can act afterwards, so the run
   * stops at the signed agreement rather than pretending the service can act for them.
   */
  payee?: string;
  /**
   * Stop after the payer registers and funds, so the agreement waits on the payee's signature.
   * The counterparty panel then completes it through `complete`, which is the owner's model:
   * create and register, the other party signs, then the run starts.
   */
  awaitSignature?: boolean;
}

interface TxLike {
  hash: `0x${string}`;
  blockNumber: number;
}

/**
 * The chain operations the runner needs, in the same shape `ArcClient` exposes. Narrowed to an
 * interface so a unit test can drive the whole flow with no RPC and no key.
 */
export interface DemoChain {
  chainId: number;
  registry: `0x${string}`;
  usdc: `0x${string}`;
  gradedTypehash(): Promise<`0x${string}`>;
  usdcBalance(holder: `0x${string}`): Promise<bigint>;
  approveUsdc(key: `0x${string}`, spender: `0x${string}`, amount: bigint): Promise<TxLike>;
  registerAgreement(
    key: `0x${string}`,
    args: {
      agreementId: `0x${string}`;
      payee: `0x${string}`;
      verifier: `0x${string}`;
      policy: {
        policyHash: `0x${string}`;
        policyVersion: number;
        termEpochs: number;
        agreementEnd: bigint;
        flags: number;
        amounts: bigint[];
      };
    },
  ): Promise<TxLike>;
  /** True only on a registry that enforces payee acceptance (`isAccepted` exists). */
  supportsAcceptance(): Promise<boolean>;
  /** Unix seconds the payee accepted, or 0. Read back from the registry, never assumed. */
  acceptedAt(agreementId: `0x${string}`): Promise<number>;
  acceptAgreement(key: `0x${string}`, agreementId: `0x${string}`, termsHash: `0x${string}`): Promise<TxLike>;
  /** Commits the document pack hash. A registry deployed before packs reverts, which is reported. */
  commitDocumentPack(key: `0x${string}`, agreementId: `0x${string}`, packHash: `0x${string}`): Promise<TxLike>;
  openStage(key: `0x${string}`, agreementId: `0x${string}`, stageId: number): Promise<TxLike>;
  submitEvidence(
    key: `0x${string}`,
    agreementId: `0x${string}`,
    stageId: number,
    evidenceHash: `0x${string}`,
    evidenceExpiresAt: bigint,
  ): Promise<TxLike>;
  policyOf(agreementId: `0x${string}`): Promise<{ hash: `0x${string}`; version: number }>;
  nextSequence(agreementId: `0x${string}`): Promise<bigint>;
  agreementLogs(agreementId: `0x${string}`, fromBlock?: bigint): Promise<ChainLog[]>;
  attestGraded(
    key: `0x${string}`,
    att: {
      eventId: `0x${string}`;
      agreementId: `0x${string}`;
      milestoneId: number;
      action: number;
      evidenceHash: `0x${string}`;
      actionSequence: bigint;
      deadline: bigint;
      releaseBps: number;
      verdictHash: `0x${string}`;
    },
    signature: `0x${string}`,
  ): Promise<TxLike>;
  attestSigned(
    key: `0x${string}`,
    att: {
      eventId: `0x${string}`;
      agreementId: `0x${string}`;
      milestoneId: number;
      action: number;
      evidenceHash: `0x${string}`;
      actionSequence: bigint;
      deadline: bigint;
    },
    signature: `0x${string}`,
  ): Promise<TxLike>;
  withdraw(key: `0x${string}`): Promise<TxLike>;
}

export interface DemoRunnerDeps {
  chain: DemoChain;
  adjudicate(input: AdjudicateInput): Promise<Adjudication>;
  keys: { payer: `0x${string}`; payee: `0x${string}`; verifier: `0x${string}` };
  explorer: string;
  /**
   * Persist the clause text and report where it lives. A refusal is reported with its reason: a run
   * must never claim a blob id it did not get back from storage.
   */
  storeDocument?(input: {
    agreementId: `0x${string}`;
    artifact: PackArtifact;
    bytes: Uint8Array;
    contentType: string;
    sealed: boolean;
  }): Promise<{
    blobId: string;
    via: string;
    storage: string;
    readUrl: string;
    /** Whether the writer's bytes came out of `seal.encrypt`. Never inferred from `sealed` on the request. */
    sealed: boolean;
    /** Why it is not sealed, when it is not. */
    sealReason?: string | null;
    /** Length of the bytes actually written, so the runner can check the seal claim against them. */
    storedBytes: number;
  }>;
  /** Wall clock in ms. Injected so a test never depends on today's date. */
  now?: () => number;
}

export interface DemoRunnerOptions {
  maxEscrowUnits?: bigint;
  /** Runs allowed per IP in a rolling hour. */
  runsPerIpPerHour?: number;
  /** Runs across the whole service per UTC day. Protects the demo wallet from a loop. */
  dailyRunCap?: number;
  maxConcurrent?: number;
}

/** A refusal the API turns into its own status. Never a 500: a refusal is a correct outcome. */
export class DemoRefusal extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export interface DemoRunner {
  run(input: DemoRunInput, meta?: { ip?: string }): Promise<DemoRunResult>;
  /**
   * Finish a run that stopped awaiting the payee's signature. `acceptedTxHash` is the payee's own
   * transaction when they sent it themselves; without it the runner signs with the payee key it
   * holds, which is only honest when that key is the agreement's payee.
   */
  complete(previous: DemoRunResult, options?: { acceptedTxHash?: `0x${string}` }): Promise<DemoRunResult>;
}

const trimText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A decimal USDC amount to 6-decimal base units, refusing anything the float cannot carry exactly. */
function amountUnits(raw: unknown): bigint {
  if (raw === undefined || raw === null || raw === "") return parseUnits(DEMO_DEFAULT_AMOUNT, 6);
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new DemoRefusal(400, "releaseAmountUsdc must be a positive number of USDC");
  }
  // Six decimals is every unit of the ERC-20; rounding beyond that would silently change the escrow.
  const text = value.toFixed(6);
  return parseUnits(text, 6);
}

export function createDemoRunner(deps: DemoRunnerDeps, options: DemoRunnerOptions = {}): DemoRunner {
  const maxEscrow = options.maxEscrowUnits ?? DEMO_MAX_ESCROW_UNITS;
  const perHour = options.runsPerIpPerHour ?? 4;
  const dailyCap = options.dailyRunCap ?? 120;
  const maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT_RUNS;
  const clock = deps.now ?? (() => Date.now());

  const perIp = new Map<string, { count: number; windowStart: number }>();
  let day = "";
  let dayCount = 0;
  let active = 0;
  /** One check per process: a v1.1 registry must not be discovered halfway through a run. */
  let gradedChecked = false;

  const addresses = {
    payer: privateKeyToAccount(deps.keys.payer).address,
    payee: privateKeyToAccount(deps.keys.payee).address,
    verifier: privateKeyToAccount(deps.keys.verifier).address,
  };

  const assertGraded = async (): Promise<void> => {
    if (gradedChecked) return;
    const onchain = await deps.chain.gradedTypehash().catch(() => null);
    if (!onchain || onchain.toLowerCase() !== GRADED_ATTESTATION_TYPEHASH.toLowerCase()) {
      throw new DemoRefusal(
        503,
        "the configured registry does not expose graded settlement (attestGraded); point DEMO_REGISTRY_ADDRESS at a graded deployment",
        { registry: deps.chain.registry, expectedTypehash: GRADED_ATTESTATION_TYPEHASH, found: onchain },
      );
    }
    gradedChecked = true;
  };

  /** Admission is counted before the work starts, so a burst from one IP cannot slip past the cap. */
  const admit = (ip: string): void => {
    const now = clock();
    const utcDay = new Date(now).toISOString().slice(0, 10);
    if (utcDay !== day) {
      day = utcDay;
      dayCount = 0;
    }
    if (dayCount >= dailyCap) {
      throw new DemoRefusal(429, "the demo has reached its daily run cap; try again tomorrow", {
        retryAfterSeconds: 3600,
      });
    }
    const entry = perIp.get(ip);
    if (!entry || now - entry.windowStart >= 3_600_000) {
      perIp.set(ip, { count: 1, windowStart: now });
    } else if (entry.count >= perHour) {
      throw new DemoRefusal(429, `this address may run the demo ${perHour} times an hour`, {
        retryAfterSeconds: Math.ceil((entry.windowStart + 3_600_000 - now) / 1000),
      });
    } else {
      entry.count += 1;
    }
    if (active >= maxConcurrent) {
      throw new DemoRefusal(429, "the demo is already running another agreement; try again in a moment", {
        retryAfterSeconds: 15,
      });
    }
  };

  const describeError = (error: unknown): string =>
    error instanceof Error ? (error.message.split("\n")[0] ?? error.message) : String(error);

  /**
   * Publish the pack's artifacts and commit its hash. Each artifact is reported separately: storage
   * failing for one does not hide that another landed, and a refusal is never turned into a blob id.
   */
  const publishPack = async (args: {
    agreementId: `0x${string}`;
    clause: string;
    evidence: string;
    policyHash: `0x${string}`;
    policyVersion: number;
    names: PackArtifact[];
  }): Promise<DocumentPackStatus> => {
    const policyDocument = {
      version: args.policyVersion,
      registryPolicyHash: args.policyHash,
      plainRule:
        "The juror reads the evidence against the clause and returns a share of the escrow; the verifier signs that share.",
      releaseOnApproval: true,
      stages: [{ index: 0 }],
    };
    const built = buildDocumentPack({
      agreementId: args.agreementId,
      clause: args.clause,
      policy: policyDocument,
      evidence: args.evidence,
    });
    const documents = packDocuments({ clause: args.clause, policy: policyDocument, evidence: args.evidence });

    const artifacts: PackArtifactStatus[] = [];
    for (const name of PACK_ARTIFACTS) {
      const document = documents[name];
      const record: PackArtifactStatus = {
        name,
        hash: built.artifacts[name].hash,
        status: "pending",
        via: null,
        blobId: null,
        storage: null,
        readUrl: null,
        // Pending means nothing was written, so nothing is sealed — the requirement travels separately.
        sealed: false,
        sealRequired: document.sealRequired,
        sealReason: document.sealRequired ? "no bytes were written for this artifact" : null,
        reason: args.names.includes(name) ? null : DEFERRED_TO_EVIDENCE,
      };
      if (args.names.includes(name)) {
        if (deps.storeDocument) {
          try {
            const stored = await deps.storeDocument({
              agreementId: args.agreementId,
              artifact: name,
              bytes: document.bytes,
              contentType: document.contentType,
              sealed: document.sealRequired,
            });
            // The seal claim is the writer's, checked against the bytes: a ciphertext is never the same
            // length as the plaintext it came from, so an equal length means the bytes were not sealed.
            const mismatch =
              stored.sealed && stored.storedBytes === document.bytes.length
                ? "the writer reported a seal but wrote the same byte count as the plaintext"
                : null;
            record.status = "stored";
            record.blobId = stored.blobId;
            record.via = stored.via;
            record.storage = stored.storage;
            record.readUrl = stored.readUrl;
            record.sealed = stored.sealed && mismatch === null;
            record.sealReason = record.sealed
              ? null
              : (mismatch ??
                stored.sealReason ??
                (document.sealRequired ? "the writer did not seal these bytes" : null));
            record.reason = null;
          } catch (error) {
            record.reason = describeError(error);
          }
        } else {
          record.reason = "no storage writer is configured on this service";
        }
      }
      artifacts.push(record);
    }

    let committed = false;
    let commitTx: `0x${string}` | null = null;
    let commitReason: string | null = null;
    try {
      const tx = await deps.chain.commitDocumentPack(deps.keys.payer, args.agreementId, built.packHash);
      committed = true;
      commitTx = tx.hash;
    } catch (error) {
      commitReason = describeError(error);
    }

    return {
      version: PACK_VERSION,
      packHash: built.packHash,
      reason: null,
      committed,
      commitTx,
      commitReason,
      artifacts,
    };
  };

  const packDetail = (status: DocumentPackStatus): string => {
    const stored = status.artifacts.filter((artifact) => artifact.status === "stored").map((artifact) => artifact.name);
    const pending = status.artifacts.filter((artifact) => artifact.status === "pending");
    const parts = [
      "The clause, the compiled policy and the evidence are hashed individually and folded into one pack hash.",
      stored.length > 0 ? `Pinned: ${stored.join(", ")}.` : null,
      pending.length > 0
        ? `Not pinned yet: ${pending.map((artifact) => `${artifact.name} (${artifact.reason})`).join("; ")}.`
        : null,
      status.committed
        ? "The pack hash is committed on Arc."
        : `The pack hash is not on chain yet: ${status.commitReason ?? "unknown"}`,
    ];
    return parts.filter(Boolean).join(" ");
  };

  const run = async (input: DemoRunInput, meta: { ip?: string } = {}): Promise<DemoRunResult> => {
    if (deps.chain.chainId !== DEMO_CHAIN_ID) {
      throw new DemoRefusal(403, "the demo runs on Arc testnet only (chain 5042002)", {
        chainId: deps.chain.chainId,
      });
    }
    const clause = trimText(input.clause);
    const evidence = trimText(input.evidence);
    if (clause.length < 10) throw new DemoRefusal(400, "the clause needs at least 10 characters");
    if (clause.length > 2_000) throw new DemoRefusal(400, "the clause must be under 2000 characters");
    if (evidence.length < 5) throw new DemoRefusal(400, "the evidence needs at least 5 characters");
    if (evidence.length > 8_000) throw new DemoRefusal(400, "the evidence must be under 8000 characters");

    const counterparty = trimText(input.payee);
    if (counterparty && !/^0x[0-9a-fA-F]{40}$/.test(counterparty)) {
      throw new DemoRefusal(400, "payee must be 0x followed by 40 hex characters");
    }
    if (counterparty && counterparty.toLowerCase() === addresses.payer.toLowerCase()) {
      throw new DemoRefusal(400, "the counterparty cannot be the payer");
    }

    await assertGraded();

    const units = amountUnits(input.releaseAmountUsdc);
    if (units > maxEscrow) {
      throw new DemoRefusal(400, `the demo escrows at most ${formatUnits(maxEscrow, 6)} USDC per run`, {
        requestedUsdc: formatUnits(units, 6),
        maxUsdc: formatUnits(maxEscrow, 6),
      });
    }

    const balance = await deps.chain.usdcBalance(addresses.payer);
    assertEscrowAllowed({ total: units, payerBalance: balance, cap: maxEscrow });

    admit(meta.ip ?? "unknown");
    active += 1;
    const startedAt = clock();
    try {
      return await execute({
        clause,
        evidence,
        units,
        startedAt,
        ...(counterparty ? { payee: counterparty as `0x${string}` } : {}),
        ...(input.awaitSignature === true ? { awaitSignature: true } : {}),
      });
    } finally {
      active -= 1;
      dayCount += 1;
    }
  };

  const execute = async (args: {
    clause: string;
    evidence: string;
    units: bigint;
    startedAt: number;
    /** Stop after registration: the agreement waits on the payee. */
    awaitSignature?: boolean;
    /** The counterparty named in the agreement; defaults to the demo party's payee. */
    payee?: `0x${string}`;
    /** Continue a run that stopped at that point, instead of registering again. */
    resume?: DemoRunResult;
    /** The payee's own acceptance transaction, when they sent it from their wallet. */
    acceptedTxHash?: `0x${string}`;
  }): Promise<DemoRunResult> => {
    const { clause, evidence, units } = args;
    const payeeAddress = args.resume?.actors.payee ?? args.payee ?? addresses.payee;
    const payeeIsServiceKey = payeeAddress.toLowerCase() === addresses.payee.toLowerCase();
    const nowSec = Math.floor(clock() / 1000);
    const agreementEnd = BigInt(nowSec + AGREEMENT_TERM_SECONDS);
    const evidenceExpiresAt = BigInt(nowSec + AGREEMENT_TERM_SECONDS + DISPUTE_TAIL_SECONDS + 3_600);
    assertUnixSeconds(Number(evidenceExpiresAt), "evidenceExpiresAt");

    const clauseHash = keccak256(toBytes(clause));
    const policyHash = keccak256(toBytes(`ReactiveEventProtocol/demo-policy/v1:${clause}`));
    const policyVersion = 1;
    const evidenceHash = keccak256(toBytes(evidence));

    const steps: DemoStep[] = [];
    const timeline: TimelineEntry[] = [];
    let agreementId: `0x${string}`;
    let pack: DocumentPackStatus = {
      version: PACK_VERSION,
      packHash: null,
      reason: null,
      committed: false,
      commitTx: null,
      commitReason: null,
      artifacts: [],
    };
    let register: { hash: `0x${string}`; blockNumber: number };

    if (args.resume) {
      // A continued run keeps the registration it already has: re-registering would revert on the
      // duplicate agreement id, and re-approving would move money for a second time.
      agreementId = args.resume.agreementId;
      // And it keeps the pack it already committed. Rebuilding the pack from the one artifact this call
      // writes produced a zero pack hash and a pack naming neither the clause nor the policy, on a run
      // whose pack was committed on Arc.
      pack = resumePack(args.resume.pack);
      const previous = args.resume.steps.find((entry) => entry.step === "register");
      register = {
        hash: String(previous?.data?.registerTx ?? `0x${"0".repeat(64)}`) as `0x${string}`,
        blockNumber: Number(previous?.data?.blockNumber ?? 0),
      };
      steps.push(
        ...args.resume.steps
          .filter((entry) => entry.step === "register" || entry.step === "pack")
          .map((entry) => ({ ...entry })),
      );
      timeline.push(...args.resume.timeline.filter((entry) => entry.action === "register"));
    } else {
      const nonce = `0x${randomBytes(32).toString("hex")}` as `0x${string}`;
      agreementId = keccak256(
        encodeAbiParameters(
          [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "bytes32" }],
          [addresses.payer, payeeAddress, addresses.verifier, clauseHash, nonce],
        ),
      );
      const approve = await deps.chain.approveUsdc(deps.keys.payer, deps.chain.registry, units);
      register = await deps.chain.registerAgreement(deps.keys.payer, {
        agreementId,
        payee: payeeAddress,
        verifier: addresses.verifier,
        policy: {
          policyHash,
          policyVersion,
          termEpochs: TERM_EPOCHS,
          agreementEnd,
          flags: 1,
          amounts: [units],
        },
      });
      steps.push({
        step: "register",
        actor: "payer",
        status: "done",
        title: "The payer locks the money",
        detail: `The clause becomes a one-stage agreement and ${formatUnits(units, 6)} USDC moves into the registry's escrow. From here the chain decides what may happen next.`,
        txHash: register.hash,
        data: {
          approveTx: approve.hash,
          registerTx: register.hash,
          blockNumber: register.blockNumber,
          escrowUsdc: formatUnits(units, 6),
          payer: addresses.payer,
        },
      });
      timeline.push({
        at: new Date(clock()).toISOString(),
        actor: "payer",
        action: "register",
        detail: `Registered the clause and escrowed ${formatUnits(units, 6)} USDC.`,
        txHash: register.hash,
      });

      pack = await publishPack({
        agreementId,
        clause,
        evidence,
        policyHash,
        policyVersion,
        names: ["clause", "policy"],
      });
      steps.push({
        step: "pack",
        actor: "walrus",
        status: pack.artifacts.every((artifact) => artifact.status === "stored") && pack.committed ? "done" : "pending",
        title: "The agreement's documents are pinned",
        detail: packDetail(pack),
        data: { ...pack },
      });
      timeline.push({
        at: new Date(clock()).toISOString(),
        actor: "payer",
        action: pack.committed ? "pack" : "pack-pending",
        detail: pack.committed
          ? `Committed the document pack ${pack.packHash} on Arc.`
          : `The document pack ${pack.packHash ?? "(hash unknown)"} is not on chain yet: ${pack.commitReason ?? "unknown"}`,
        ...(pack.commitTx ? { txHash: pack.commitTx } : {}),
      });
    }

    // The payee's countersignature. A registry without `isAccepted` predates the gate, so the step is
    // recorded pending with its reason instead of claiming a signature that never landed.
    const enforced = await deps.chain.supportsAcceptance().catch(() => false);
    const acceptance: AcceptanceRecord = args.resume?.acceptance ?? {
      state: enforced ? "pending" : "unavailable",
      enforced,
      signer: payeeAddress,
      termsHash: policyHash,
      at: null,
      txHash: null,
      ...(enforced
        ? {}
        : {
            reason:
              "the deployed registry predates payee acceptance, so this agreement opened without a countersignature",
          }),
    };
    acceptance.enforced = enforced;

    if (args.awaitSignature) {
      // Registered and funded, and nothing else: the payee has not signed, so the stage stays LOCKED
      // and the rail cannot show a single later step as done.
      steps.push({
        step: "accept",
        actor: "payee",
        status: "pending",
        title: "The payee countersigns the terms",
        detail: enforced
          ? `Waiting on the payee at ${payeeAddress}. No payee action can run until they sign.`
          : (acceptance.reason ?? ""),
        data: { status: "pending", signer: payeeAddress, termsHash: policyHash, payeeIsDemoParty: payeeIsServiceKey },
      });
      return {
        ok: true,
        runId: `demo_${randomBytes(6).toString("hex")}`,
        chainId: deps.chain.chainId,
        registry: deps.chain.registry,
        explorer: deps.explorer,
        agreementId,
        // The parties this agreement names, not the service's own keys: an acceptance is checked
        // against this payee, and recording the service's address here refuses the real one.
        actors: { payer: addresses.payer, payee: payeeAddress, verifier: addresses.verifier },
        clause,
        evidence,
        termsHash: policyHash,
        acceptance,
        awaitingAcceptance: true,
        awaitingPayeeAction: false,
        pack,
        timeline,
        evidenceHash,
        policyHash,
        policyVersion,
        escrowUsdc: formatUnits(units, 6),
        releaseBps: 0,
        split: { releasedUsdc: "0", refundedUsdc: "0" },
        verdict: null,
        verdictHash: null,
        eventId: null,
        settled: false,
        steps,
        pending: [
          {
            step: "accept",
            reason: enforced
              ? "registered and funded; waiting on the payee's signature"
              : (acceptance.reason ?? "acceptance is not enforced by this registry"),
          },
          ...pendingStorage(pack),
        ],
        durationMs: clock() - args.startedAt,
      };
    }

    if (enforced) {
      if (args.acceptedTxHash) {
        // A caller-supplied "the payee signed" is a claim, and this is the read that settles it: the
        // registry must show the acceptance before the run treats the terms as signed.
        const onchain = await deps.chain.acceptedAt(agreementId);
        if (onchain === 0) {
          throw new DemoRefusal(
            409,
            "the registry shows no acceptance for this agreement; the payee's transaction either reverted or was not mined",
            { agreementId, claimedTx: args.acceptedTxHash },
          );
        }
      }
      if (!args.acceptedTxHash && !payeeIsServiceKey) {
        throw new DemoRefusal(
          409,
          `the counterparty at ${payeeAddress} has not signed, and this service holds no key for that address; send them the agreement link`,
          { payee: payeeAddress },
        );
      }
      const acceptTx =
        args.acceptedTxHash ?? (await deps.chain.acceptAgreement(deps.keys.payee, agreementId, policyHash)).hash;
      acceptance.state = "accepted";
      acceptance.txHash = acceptTx;
      acceptance.at = new Date(clock()).toISOString();
      acceptance.reason = undefined;
      steps.push({
        step: "accept",
        actor: "payee",
        status: "done",
        title: "The payee countersigns the terms",
        detail: args.acceptedTxHash
          ? "The payee signed from their own wallet. The transaction names the agreement and the terms hash the payer registered, and the registry checked that its sender is the payee."
          : "The payee's own account signs the terms hash the payer registered. Until this landed, the registry refused every payee action on this agreement.",
        txHash: acceptTx,
        data: {
          termsHash: policyHash,
          signer: payeeAddress,
          acceptedAt: acceptance.at,
          sentByPayeeWallet: Boolean(args.acceptedTxHash),
        },
      });
      timeline.push({
        at: acceptance.at,
        actor: "payee",
        action: "accept",
        detail: `Countersigned terms hash ${policyHash}.`,
        txHash: acceptTx,
      });
    } else {
      steps.push({
        step: "accept",
        actor: "payee",
        status: "pending",
        title: "The payee countersigns the terms",
        detail: acceptance.reason ?? "",
        data: { status: "pending", reason: acceptance.reason ?? "acceptance is not enforced by this registry" },
      });
    }

    if (!payeeIsServiceKey) {
      // Signed, and the rest is the counterparty's own work: opening the stage and submitting
      // evidence are payee-only calls, so this service stops rather than failing one on their behalf.
      return {
        ok: true,
        runId: `demo_${randomBytes(6).toString("hex")}`,
        chainId: deps.chain.chainId,
        registry: deps.chain.registry,
        explorer: deps.explorer,
        agreementId,
        actors: { payer: addresses.payer, payee: payeeAddress, verifier: addresses.verifier },
        clause,
        evidence,
        termsHash: policyHash,
        acceptance,
        awaitingAcceptance: false,
        awaitingPayeeAction: true,
        pack,
        timeline,
        evidenceHash,
        policyHash,
        policyVersion,
        escrowUsdc: formatUnits(units, 6),
        releaseBps: 0,
        split: { releasedUsdc: "0", refundedUsdc: "0" },
        verdict: null,
        verdictHash: null,
        eventId: null,
        settled: false,
        steps,
        pending: [
          {
            step: "open",
            reason: `the counterparty at ${payeeAddress} signs and submits from their own account; this service does not hold that key`,
          },
        ],
        durationMs: clock() - args.startedAt,
      };
    }

    const open = await deps.chain.openStage(deps.keys.payee, agreementId, 0);
    timeline.push({
      at: new Date(clock()).toISOString(),
      actor: "payee",
      action: "open",
      detail: "Opened the stage; the work starts here.",
      txHash: open.hash,
    });
    steps.push({
      step: "open",
      actor: "payee",
      status: "done",
      title: "The payee opens the stage",
      detail:
        "The payee is the only one who can open their own stage, so starting the work is a real act by them, not a setting.",
      txHash: open.hash,
      data: { openTx: open.hash, blockNumber: open.blockNumber },
    });

    const submit = await deps.chain.submitEvidence(deps.keys.payee, agreementId, 0, evidenceHash, evidenceExpiresAt);
    timeline.push({
      at: new Date(clock()).toISOString(),
      actor: "payee",
      action: "submit",
      detail: `Committed evidence hash ${evidenceHash}.`,
      txHash: submit.hash,
    });
    steps.push({
      step: "submit",
      actor: "payee",
      status: "done",
      title: "The proof is committed",
      detail:
        "Only a fingerprint of the evidence goes on chain. Anyone can check that the text the juror read is the text that was committed.",
      txHash: submit.hash,
      data: {
        submitTx: submit.hash,
        blockNumber: submit.blockNumber,
        evidenceHash,
        evidenceExpiresAt: Number(evidenceExpiresAt),
        evidenceExpiresAtIso: new Date(Number(evidenceExpiresAt) * 1000).toISOString(),
      },
    });

    // The evidence artifact joins the pack at submission: same collection, its own hash, its own
    // status. A refusal here leaves the other two artifacts pinned and says which one is missing.
    const evidencePack = await publishPack({
      agreementId,
      clause,
      evidence,
      policyHash,
      policyVersion,
      names: ["evidence"],
    });
    pack = {
      ...pack,
      artifacts: [
        ...pack.artifacts.filter((a) => a.name !== "evidence"),
        ...evidencePack.artifacts.filter((a) => a.name === "evidence"),
      ],
    };
    const evidenceArtifact = pack.artifacts.find((artifact) => artifact.name === "evidence");
    steps.push({
      step: "store",
      actor: "walrus",
      status: evidenceArtifact?.status === "stored" ? "done" : "pending",
      title: "The evidence joins the document pack",
      detail:
        evidenceArtifact?.status === "stored"
          ? `The evidence is stored at ${evidenceArtifact.blobId} in the same collection as the clause and the policy, so one pack hash reaches all three.`
          : `The evidence was passed to the juror inline and its hash committed on Arc. The storage leg is pending: ${evidenceArtifact?.reason ?? "no reason reported"}. No blob is claimed for this run.`,
      data: {
        status: evidenceArtifact?.status ?? "pending",
        blobId: evidenceArtifact?.blobId ?? null,
        hash: evidenceArtifact?.hash ?? null,
        // A missing artifact is not sealed; the old default of `true` claimed a ciphertext for a run
        // that stored nothing.
        sealed: evidenceArtifact?.sealed ?? false,
        sealRequired: evidenceArtifact?.sealRequired ?? true,
        sealReason: evidenceArtifact?.sealReason ?? evidenceArtifact?.reason ?? "no artifact was written",
        reason: evidenceArtifact?.reason ?? null,
      },
    });

    const adjudication = await deps.adjudicate({
      clause,
      evidence: [{ ref: "evidence", text: evidence }],
    });
    const verdict = adjudication.verdict;
    const verdictHash = adjudication.content.hash;
    const releaseBps = verdict.releaseBps;

    steps.push({
      step: "verdict",
      actor: "juror",
      status: "done",
      title: "The juror grades the proof",
      detail: verdict.rationale,
      data: {
        decision: verdict.decision,
        releaseBps,
        verdictHash,
        citations: verdict.citations,
        model: verdict.model,
        promptVersion: verdict.promptVersion,
        confidence: verdict.confidence,
      },
    });

    // Sequence and policy are read from the chain: the contract compares both, and a value assumed
    // here is a settlement that reverts (or a signature that recovers another verifier).
    const policy = await deps.chain.policyOf(agreementId);
    const actionSequence = BigInt(await deps.chain.nextSequence(agreementId));
    const deadline = BigInt(Math.floor(clock() / 1000) + DEADLINE_SECONDS);
    const logs = await deps.chain.agreementLogs(agreementId, BigInt(register.blockNumber));
    const previousEventId =
      headOf(deriveHistory(logs, { observedAt: new Date(clock()).toISOString() }).envelopes)?.eventId ?? null;
    const rejected = verdict.decision === "reject";
    const action = rejected ? 2 : 1;
    const eventId = deriveAttestationEventId({
      agreementId,
      milestoneId: 0,
      eventType: rejected ? "MILESTONE_REJECTED" : "MILESTONE_VERIFIED",
      actionSequence,
      evidenceCommitment: evidenceHash,
      previousEventId,
      policyHash: policy.hash,
      policyVersion: policy.version,
    });

    const domain = eip712Domain(deps.chain.registry, DEMO_CHAIN_ID);
    const verifierAccount = privateKeyToAccount(deps.keys.verifier);
    // Eleven fields for a graded settlement: policyHash and policyVersion are inside the signature
    // although the call omits them. A rejection takes the frozen nine-field path instead, because
    // `attest` verifies the base digest and only `attestGraded` accepts the graded one.
    const gradedMessage = {
      eventId,
      agreementId,
      milestoneId: 0,
      action,
      evidenceHash,
      policyHash: policy.hash,
      policyVersion: policy.version,
      actionSequence,
      deadline,
      releaseBps,
      verdictHash,
    };
    const baseMessage = {
      eventId,
      agreementId,
      milestoneId: 0,
      action,
      evidenceHash,
      policyHash: policy.hash,
      policyVersion: policy.version,
      actionSequence,
      deadline,
    };
    const signature = rejected
      ? await verifierAccount.signTypedData({
          domain,
          types: ATTESTATION_TYPES,
          primaryType: "EventAttestation",
          message: baseMessage,
        })
      : await verifierAccount.signTypedData({
          domain,
          types: GRADED_ATTESTATION_TYPES,
          primaryType: "GradedEventAttestation",
          message: gradedMessage,
        });
    const digest = rejected
      ? hashTypedData({ domain, types: ATTESTATION_TYPES, primaryType: "EventAttestation", message: baseMessage })
      : hashTypedData({
          domain,
          types: GRADED_ATTESTATION_TYPES,
          primaryType: "GradedEventAttestation",
          message: gradedMessage,
        });

    steps.push({
      step: "sign",
      actor: "verifier",
      status: "done",
      title: "The verifier signs the grade",
      detail: rejected
        ? "The verifier signs the refusal: the evidence hash, the agreement and the sequence, under the frozen attestation the registry verifies. It cannot be reused for another agreement."
        : `One signature covers the evidence hash, the ${releaseBps / 100}% release and a hash of the juror's reasoning. It cannot be reused for a different fraction or another agreement.`,
      data: {
        signature,
        action,
        actionSequence: Number(actionSequence),
        deadline: Number(deadline),
        releaseBps,
        verdictHash,
        policyHash: policy.hash,
        policyVersion: policy.version,
        digest,
        expectedSigner: addresses.verifier,
      },
    });

    const releasedUnits = (units * BigInt(releaseBps)) / 10_000n;
    const refundedUnits = rejected ? 0n : units - releasedUnits;

    const settle = rejected
      ? await deps.chain.attestSigned(
          deps.keys.verifier,
          { eventId, agreementId, milestoneId: 0, action, evidenceHash, actionSequence, deadline },
          signature,
        )
      : await deps.chain.attestGraded(
          deps.keys.verifier,
          {
            eventId,
            agreementId,
            milestoneId: 0,
            action,
            evidenceHash,
            actionSequence,
            deadline,
            releaseBps,
            verdictHash,
          },
          signature,
        );

    // The split is credited, then claimed. A failed claim leaves the money in pendingWithdrawals,
    // which is a claimable fact, not a lost one — so it is reported, not thrown.
    const claims: Array<{ actor: "payer" | "payee"; amountUsdc: string; txHash?: string; error?: string }> = [];
    if (!rejected) {
      const legs = [
        { actor: "payee" as const, key: deps.keys.payee, units: releasedUnits },
        { actor: "payer" as const, key: deps.keys.payer, units: refundedUnits },
      ];
      for (const leg of legs) {
        if (leg.units === 0n) continue;
        try {
          const claim = await deps.chain.withdraw(leg.key);
          claims.push({ actor: leg.actor, amountUsdc: formatUnits(leg.units, 6), txHash: claim.hash });
        } catch (error) {
          claims.push({
            actor: leg.actor,
            amountUsdc: formatUnits(leg.units, 6),
            error: error instanceof Error ? error.message.split("\n")[0] : String(error),
          });
        }
      }
    }

    timeline.push({
      at: new Date(clock()).toISOString(),
      actor: "arc",
      action: rejected ? "reject" : "settle",
      detail: rejected
        ? "The juror refused the proof; the stage reopened and the escrow stayed locked."
        : `Released ${formatUnits(releasedUnits, 6)} USDC to the payee and returned ${formatUnits(refundedUnits, 6)} USDC to the payer.`,
      txHash: settle.hash,
    });
    steps.push({
      step: "settle",
      actor: "arc",
      status: "done",
      title: rejected ? "Arc refuses the proof" : "Arc pays out",
      detail: rejected
        ? "The juror refused the proof, so nothing is paid. The stage reopens for a new submission and the escrow stays locked."
        : `${formatUnits(releasedUnits, 6)} USDC is released to the payee and ${formatUnits(refundedUnits, 6)} USDC returns to the payer, in one transaction.`,
      txHash: settle.hash,
      data: {
        settleTx: settle.hash,
        blockNumber: settle.blockNumber,
        releasedUsdc: formatUnits(releasedUnits, 6),
        refundedUsdc: formatUnits(refundedUnits, 6),
        releasedUnits: releasedUnits.toString(),
        refundedUnits: refundedUnits.toString(),
        releaseBps,
        verdictHash,
        eventId,
        claims,
      },
    });

    return {
      ok: true,
      runId: `demo_${randomBytes(6).toString("hex")}`,
      chainId: deps.chain.chainId,
      registry: deps.chain.registry,
      explorer: deps.explorer,
      agreementId,
      actors: addresses,
      clause,
      evidence,
      termsHash: policy.hash,
      acceptance,
      awaitingAcceptance: false,
      awaitingPayeeAction: false,
      pack,
      timeline,
      evidenceHash,
      policyHash: policy.hash,
      policyVersion: policy.version,
      escrowUsdc: formatUnits(units, 6),
      releaseBps,
      split: {
        releasedUsdc: formatUnits(releasedUnits, 6),
        refundedUsdc: formatUnits(refundedUnits, 6),
      },
      verdict: {
        decision: verdict.decision,
        releaseBps,
        rationale: verdict.rationale,
        citations: verdict.citations.map((citation) => ({
          ref: citation.evidenceRef,
          excerpt: citation.excerpt,
        })),
        confidence: verdict.confidence,
        model: verdict.model,
        promptVersion: verdict.promptVersion,
      },
      verdictHash,
      eventId,
      settled: !rejected,
      steps,
      pending: pendingStorage(pack),
      durationMs: clock() - args.startedAt,
    };
  };

  /**
   * Finish an agreement that stopped awaiting its counterparty. The payee's acceptance is the first
   * thing this does, and it is a real transaction from the payee's account (or the payee's own tx,
   * passed in); everything after it is the same path a one-shot run takes.
   */
  const complete = async (
    previous: DemoRunResult,
    options: { acceptedTxHash?: `0x${string}` } = {},
  ): Promise<DemoRunResult> => {
    if (!previous.awaitingAcceptance) {
      throw new DemoRefusal(409, "this agreement is not waiting on a signature", {
        acceptance: previous.acceptance.state,
      });
    }
    if (previous.acceptance.state === "declined") {
      throw new DemoRefusal(409, "the payee declined this agreement; it cannot be started", {
        acceptance: previous.acceptance.state,
      });
    }
    if (deps.chain.chainId !== DEMO_CHAIN_ID) {
      throw new DemoRefusal(403, "the demo runs on Arc testnet only (chain 5042002)", {
        chainId: deps.chain.chainId,
      });
    }
    const units = parseUnits(previous.escrowUsdc, 6);
    const balance = await deps.chain.usdcBalance(addresses.payer);
    assertEscrowAllowed({ total: units, payerBalance: balance, cap: maxEscrow });
    return execute({
      clause: previous.clause,
      evidence: previous.evidence,
      units,
      startedAt: clock(),
      resume: previous,
      ...(options.acceptedTxHash ? { acceptedTxHash: options.acceptedTxHash } : {}),
    });
  };

  return { run, complete };
}
