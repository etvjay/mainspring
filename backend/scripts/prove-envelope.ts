/**
 * Proof on Arc testnet: one agreement through submit → reject → resubmit → approve, with every
 * envelope id derived from the record's own fields and then compared to a reconstruction from the
 * chain's logs.
 *
 *   AGREE=1 node --experimental-transform-types backend/scripts/prove-envelope.ts
 *
 * It holds all three party keys (payer, payee, verifier) — this is a protocol proof, not an authority
 * proof; `proof-client-only.ts` and `proof-contractor-only.ts` cover the split. It spends testnet
 * USDC for gas and escrow only, and refuses to run against any chain but Arc testnet 5042002.
 *
 * The point of the run: the attestation's `eventId` is computed here from
 * (agreement, stage, type, actionSequence, evidence commitment, previous event id) *before* signing,
 * signed into the EIP-712 payload, and then re-derived from the resulting `ExecutionReceipt` log. If
 * the two differ, the envelope is a log line rather than a commitment, and this script fails.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  ARC_CHAIN,
  EVENT_TYPES,
  type EventEnvelope,
  type Hex,
  REACTIVE_EVENT_REGISTRY_ABI,
  verifyEnvelope,
} from "@mainspring/shared";
import { http, createPublicClient, keccak256, toBytes, toHex } from "viem";
import type { Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../src/chain/arc.ts";
import { config, fromRoot } from "../src/config.ts";
import { type ChainLog, deriveAttestationEventId, deriveHistory, headOf } from "../src/events/envelope-history.ts";
import { Store } from "../src/store/index.ts";

const AGREE_USDC = "0.005";

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function keys(): { payer: Hex; payee: Hex; verifier: Hex } {
  const explicit = {
    payer: process.env.PAYER_PRIVATE_KEY ?? "",
    payee: process.env.PAYEE_PRIVATE_KEY ?? "",
    verifier: process.env.VERIFIER_PRIVATE_KEY ?? "",
  };
  if (explicit.payer && explicit.payee && explicit.verifier)
    return explicit as { payer: Hex; payee: Hex; verifier: Hex };
  const file = fromRoot(process.env.ARC_KEYS_FILE ?? "data/arc-actors-keys.json");
  if (!existsSync(file)) fail(`no keys: set PAYER_PRIVATE_KEY/PAYEE_PRIVATE_KEY/VERIFIER_PRIVATE_KEY or ${file}`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as { client: Hex; contractor: Hex; verifier: Hex };
  return { payer: raw.client, payee: raw.contractor, verifier: raw.verifier };
}

const registry = (process.env.REGISTRY_ADDRESS ?? "0xda9B33c3122f706EEc69c804ad920736C4499CBf") as Hex;
const arc = new ArcClient(registry);
const pub = createPublicClient({ transport: http(ARC_CHAIN.rpc) });
const actors = keys();
const payer = privateKeyToAccount(actors.payer);
const payee = privateKeyToAccount(actors.payee);
const verifier = privateKeyToAccount(actors.verifier);

const chainId = await pub.getChainId();
if (chainId !== ARC_CHAIN.id) fail(`refusing to run against chain ${chainId}; this proof is Arc testnet only`);

const amount = 5_000n; // 0.005 USDC per stage, 6 decimals
const stageCount = 2;
const total = amount * BigInt(stageCount);

const now = Math.floor(Date.now() / 1000);
const agreementId = keccak256(toBytes(`envelope-proof:${now}:${payer.address}`));
const policyHash = keccak256(toBytes(`envelope-proof-policy:${now}`));
const agreementEnd = BigInt(now + 30 * 86_400);
const evidenceExpiresAt = BigInt(now + 120 * 86_400);

console.log(
  JSON.stringify({
    step: "start",
    registry,
    chainId,
    agreementId,
    payer: payer.address,
    payee: payee.address,
    verifier: verifier.address,
  }),
);

// ---------------------------------------------------------------- register

const approve = await arc.send(actors.payer, {
  address: config.arc.usdc,
  abi: [
    {
      type: "function",
      name: "approve",
      stateMutability: "nonpayable",
      inputs: [
        { name: "spender", type: "address" },
        { name: "amount", type: "uint256" },
      ],
      outputs: [{ type: "bool" }],
    },
  ] as unknown as Abi,
  functionName: "approve",
  args: [registry, total],
});
console.log(JSON.stringify({ step: "usdc.approve", tx: approve.hash }));

const registered = await arc.registerAgreement(actors.payer, {
  agreementId,
  payee: payee.address,
  verifier: verifier.address,
  policy: {
    policyHash,
    policyVersion: 1,
    termEpochs: 53,
    agreementEnd,
    flags: 1,
    amounts: [amount, amount],
  },
});
console.log(JSON.stringify({ step: "registerAgreement", tx: registered.hash }));

const open0 = await arc.openStage(actors.payee, agreementId, 0);
console.log(JSON.stringify({ step: "openStage:0", tx: open0.hash }));

// ---------------------------------------------------------------- evidence 1 → reject

const evidence1 = keccak256(toBytes(`envelope-proof-evidence-1:${now}`));
const submit1 = await arc.submitEvidence(actors.payee, agreementId, 0, evidence1, evidenceExpiresAt);
console.log(JSON.stringify({ step: "submitEvidence:0:v1", tx: submit1.hash, evidence: evidence1 }));

/** Derive the id the chain's own logs will recompute, then sign it. */
async function attestWithDerivedId(input: {
  milestoneId: number;
  action: 1 | 2;
  evidenceCommitment: Hex;
}): Promise<{ tx: string; eventId: Hex; actionSequence: number }> {
  const logs = await arc.agreementLogs(agreementId);
  const head = headOf(deriveHistory(logs, { observedAt: new Date().toISOString() }).envelopes);
  const actionSequence = await arc.nextSequence(agreementId);
  const policy = await arc.policyOf(agreementId);
  const eventId = deriveAttestationEventId({
    agreementId,
    milestoneId: input.milestoneId,
    eventType: input.action === 1 ? "MILESTONE_VERIFIED" : "MILESTONE_REJECTED",
    actionSequence,
    evidenceCommitment: input.evidenceCommitment,
    previousEventId: head?.eventId ?? null,
    policyHash: policy.hash,
    policyVersion: policy.version,
  });
  const sent = await arc.attest(actors.verifier, {
    eventId,
    agreementId,
    milestoneId: input.milestoneId,
    action: input.action,
    evidenceHash: input.evidenceCommitment,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  });
  return { tx: sent.hash, eventId, actionSequence: Number(sent.actionSequence) };
}

const rejected = await attestWithDerivedId({ milestoneId: 0, action: 2, evidenceCommitment: evidence1 });
console.log(JSON.stringify({ step: "attest:0:REJECT", tx: rejected.tx, eventId: rejected.eventId }));

// ---------------------------------------------------------------- resubmit → approve → advance

const evidence2 = keccak256(toBytes(`envelope-proof-evidence-2:${now}`));
const submit2 = await arc.submitEvidence(actors.payee, agreementId, 0, evidence2, evidenceExpiresAt);
console.log(JSON.stringify({ step: "submitEvidence:0:v2", tx: submit2.hash, evidence: evidence2 }));

const verified0 = await attestWithDerivedId({ milestoneId: 0, action: 1, evidenceCommitment: evidence2 });
console.log(JSON.stringify({ step: "attest:0:APPROVE", tx: verified0.tx, eventId: verified0.eventId }));

// Stage 1 opened by the payment. Submit and approve it so the agreement completes.
const evidence3 = keccak256(toBytes(`envelope-proof-evidence-3:${now}`));
const submit3 = await arc.submitEvidence(actors.payee, agreementId, 1, evidence3, evidenceExpiresAt);
console.log(JSON.stringify({ step: "submitEvidence:1", tx: submit3.hash, evidence: evidence3 }));

const verified1 = await attestWithDerivedId({ milestoneId: 1, action: 1, evidenceCommitment: evidence3 });
console.log(JSON.stringify({ step: "attest:1:APPROVE", tx: verified1.tx, eventId: verified1.eventId }));

// ---------------------------------------------------------------- reconstruct and compare

const logs: ChainLog[] = await arc.agreementLogs(agreementId);
if (logs.length === 0) fail("the chain returned no logs for the agreement");

const reconstructed = deriveHistory(logs, { observedAt: new Date().toISOString(), checkAttestedIds: true });
if (reconstructed.attestedIdMismatches.length > 0) {
  fail(`the chain's attested ids do not match the derived ones: ${JSON.stringify(reconstructed.attestedIdMismatches)}`);
}

// Every record must verify on its own and in the chain.
const seen = new Set<string>();
const failures: string[] = [];
reconstructed.envelopes.forEach((envelope, index) => {
  const result = verifyEnvelope(envelope, {
    previous: index === 0 ? null : (reconstructed.envelopes[index - 1] as EventEnvelope),
    eventSequence: index + 1,
    seen: new Set(seen),
  });
  if (!result.ok) failures.push(`${envelope.eventType}#${envelope.eventSequence}: ${result.reasons.join(",")}`);
  seen.add(envelope.eventId.toLowerCase());
});
if (failures.length > 0) fail(`records failed verification: ${failures.join("; ")}`);

// The derived ids the verifier signed must equal the ones the reconstruction produced.
const expected = new Map<string, Hex>([
  ["MILESTONE_REJECTED", rejected.eventId],
  ["MILESTONE_VERIFIED", verified0.eventId],
]);
for (const [eventType, eventId] of expected) {
  const found = reconstructed.envelopes.find((e) => e.eventType === eventType);
  if (!found) fail(`reconstruction is missing ${eventType}`);
  if (found.eventId !== eventId) fail(`${eventType}: signed ${eventId}, reconstructed ${found.eventId}`);
}
const verified1Record = reconstructed.envelopes.filter((e) => e.eventType === "MILESTONE_VERIFIED").at(-1);
if (verified1Record?.eventId !== verified1.eventId)
  fail(`stage 1: signed ${verified1.eventId}, reconstructed ${verified1Record?.eventId}`);

// A durable store written live must hold the same ids as the reconstruction.
const store = new Store(process.env.DATA_DIR ?? config.dataDir);
store.syncEnvelopes(reconstructed.envelopes);
const persisted = store.envelopes(agreementId);
if (persisted.map((e) => e.eventId).join(",") !== reconstructed.envelopes.map((e) => e.eventId).join(",")) {
  fail("the persisted history does not equal the reconstruction");
}

const summary = {
  agreementId,
  registry,
  chainId: ARC_CHAIN.id,
  blocks: { first: logs[0]?.blockNumber, last: logs.at(-1)?.blockNumber },
  signedEventIds: { rejected: rejected.eventId, verified0: verified0.eventId, verified1: verified1.eventId },
  counts: {
    logs: logs.length,
    envelopes: reconstructed.envelopes.length,
    byType: Object.fromEntries(
      EVENT_TYPES.map((type) => [type, reconstructed.envelopes.filter((e) => e.eventType === type).length]).filter(
        ([, n]) => (n as number) > 0,
      ),
    ),
  },
  history: reconstructed.envelopes.map((e) => ({
    sequence: e.eventSequence,
    type: e.eventType,
    milestoneId: e.milestoneId,
    actionSequence: e.actionSequence,
    eventId: e.eventId,
    previousEventId: e.previousEventId,
    evidenceCommitment: e.evidenceCommitment,
    occurredAt: e.occurredAt,
    tx: e.sourceId,
  })),
  verdict: "PASS",
};

const out = fromRoot(process.env.PROOF_OUT ?? `${config.dataDir}/envelope-proof.json`);
writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ step: "done", out, verdict: summary.verdict, envelopes: summary.counts.envelopes }));
console.log(toHex(new TextEncoder().encode("ok")));
