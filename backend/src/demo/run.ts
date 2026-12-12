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
import { ARC_CHAIN, ATTESTATION_TYPES, eip712Domain } from "@mainspring/shared";
import { encodeAbiParameters, formatUnits, hashTypedData, keccak256, parseUnits, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ChainLog } from "../events/envelope-history.ts";
import { deriveAttestationEventId, deriveHistory, headOf } from "../events/envelope-history.ts";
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

export type DemoStepId = "register" | "open" | "submit" | "store" | "verdict" | "sign" | "settle";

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
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number;
  escrowUsdc: string;
  releaseBps: number;
  split: { releasedUsdc: string; refundedUsdc: string };
  verdict: {
    decision: string;
    releaseBps: number;
    rationale: string;
    citations: Array<{ ref: string; excerpt: string }>;
    confidence: number;
    model: string;
    promptVersion: string;
  };
  verdictHash: `0x${string}`;
  eventId: `0x${string}`;
  settled: boolean;
  steps: DemoStep[];
  pending: Array<{ step: DemoStepId; reason: string }>;
  durationMs: number;
}

export interface DemoRunInput {
  clause: string;
  evidence: string;
  releaseAmountUsdc?: number;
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

  const run = async (input: DemoRunInput, meta: { ip?: string } = {}): Promise<DemoRunResult> => {
    if (deps.chain.chainId !== DEMO_CHAIN_ID || ARC_CHAIN.id !== DEMO_CHAIN_ID) {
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
      return await execute({ clause, evidence, units, startedAt });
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
  }): Promise<DemoRunResult> => {
    const { clause, evidence, units } = args;
    const nowSec = Math.floor(clock() / 1000);
    const agreementEnd = BigInt(nowSec + AGREEMENT_TERM_SECONDS);
    const evidenceExpiresAt = BigInt(nowSec + AGREEMENT_TERM_SECONDS + DISPUTE_TAIL_SECONDS + 3_600);
    assertUnixSeconds(Number(evidenceExpiresAt), "evidenceExpiresAt");

    const clauseHash = keccak256(toBytes(clause));
    const policyHash = keccak256(toBytes(`ReactiveEventProtocol/demo-policy/v1:${clause}`));
    const policyVersion = 1;
    const nonce = `0x${randomBytes(32).toString("hex")}` as `0x${string}`;
    const agreementId = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "bytes32" }, { type: "bytes32" }],
        [addresses.payer, addresses.payee, addresses.verifier, clauseHash, nonce],
      ),
    );
    const evidenceHash = keccak256(toBytes(evidence));

    const steps: DemoStep[] = [];

    const approve = await deps.chain.approveUsdc(deps.keys.payer, deps.chain.registry, units);
    const register = await deps.chain.registerAgreement(deps.keys.payer, {
      agreementId,
      payee: addresses.payee,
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

    const open = await deps.chain.openStage(deps.keys.payee, agreementId, 0);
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

    steps.push({
      step: "store",
      actor: "walrus",
      status: "pending",
      title: "The sealed evidence would go to storage",
      detail:
        "Walrus testnet writes are down, so this run passes the evidence to the juror inline instead of storing it. The step is shown as pending rather than pretended: no blob exists for this run.",
      data: {
        status: "pending",
        reason: "Walrus testnet writes are unavailable; the evidence was passed inline and its hash committed on Arc",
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

    const domain = eip712Domain(deps.chain.registry);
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
      pending: [
        {
          step: "store",
          reason: "Walrus testnet writes are unavailable; the evidence was passed inline and its hash committed on Arc",
        },
      ],
      durationMs: clock() - args.startedAt,
    };
  };

  return { run };
}
