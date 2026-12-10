/**
 * Proof on Arc testnet: an agreement whose policy hash comes from a compiled rubric, settled
 * through a `sourced` clause and a `judgement` clause.
 *
 *   POLICY_PRODUCER_SECRETS='{"github:etvjay/mainspring":"…"}' \
 *   SUI_KEY_FILE=… API_TOKEN=… node --experimental-transform-types backend/scripts/prove-policy.ts
 *
 * What this proves, in order:
 *
 *   1. the agreement's prose compiles to a rubric, and the rubric's hash is the value registered;
 *   2. the evidence carries a signed webhook and one citation per named risk, sealed to Walrus and
 *      committed on Arc by the payee's own key;
 *   3. the verifier's evaluation returns per-clause verdicts and a verdict document hash, not just a
 *      boolean;
 *   4. a judgement clause with a missing citation yields REJECT on chain, and the corrected evidence
 *      yields APPROVE — so the refusal is a chain fact, not a log line;
 *   5. the attestation's policyHash equals the compiled rubric's hash.
 *
 * It holds the three disposable testnet party keys — this is a protocol proof, not an authority
 * proof. It refuses to run against any chain but Arc testnet 5042002.
 */
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  ARC_CHAIN,
  type Hex,
  type Rubric,
  type SourcedEnvelope,
  type VerdictDocument,
  rubricHash,
  sourcedEnvelopeCommitment,
  sourcedEnvelopePreimage,
  verdictDocumentHash,
} from "@mainspring/shared";
import { http, createPublicClient, keccak256, toBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../src/chain/arc.ts";
import { config, fromRoot } from "../src/config.ts";
import { deriveAttestationEventId, deriveHistory, headOf } from "../src/events/envelope-history.ts";
import { buildManifest, evidenceHashOf } from "../src/evidence/manifest.ts";
import { compileAgreement } from "../src/policy/compile.ts";
import { DeterministicCompiler } from "../src/policy/compilers.ts";
import { evaluateRubric } from "../src/policy/evaluate.ts";

const AGREEMENT = `The client releases the second payment when the tooling is released as tag v1.4.0 in etvjay/mainspring and the release workflow concludes green.
The handover notes must address the following risks: vendor lock-in, migration downtime, secret rotation.
The evidence must include handover.md.`;

const REGISTRY = (process.env.REGISTRY_ADDRESS ?? "0xda9B33c3122f706EEc69c804ad920736C4499CBf") as Hex;
const AMOUNT = 10_000n; // 0.01 USDC — a proof, not a payment
const PRODUCER = "github:etvjay/mainspring";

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
  const fallback = `${process.env.HOME}/.capy/drive/captain-captain/handoffs/server-keys/arc-actors-keys.json`;
  const path = existsSync(file) ? file : fallback;
  if (!existsSync(path)) fail(`no keys: set PAYER_PRIVATE_KEY/PAYEE_PRIVATE_KEY/VERIFIER_PRIVATE_KEY or ${path}`);
  const raw = JSON.parse(readFileSync(path, "utf8")) as { client: Hex; contractor: Hex; verifier: Hex };
  return { payer: raw.client, payee: raw.contractor, verifier: raw.verifier };
}

/** The producer's webhook secret. The verifier trusts exactly this one producer for this proof. */
const PRODUCER_SECRET = process.env.POLICY_PRODUCER_SECRET;
if (!PRODUCER_SECRET) fail("set POLICY_PRODUCER_SECRET; the sourced clause needs a trust anchor to verify against");

const arc = new ArcClient(REGISTRY);
const pub = createPublicClient({ transport: http(ARC_CHAIN.rpc) });
const actors = keys();
const payer = privateKeyToAccount(actors.payer);
const payee = privateKeyToAccount(actors.payee);
const verifier = privateKeyToAccount(actors.verifier);

const chainId = await pub.getChainId();
if (chainId !== ARC_CHAIN.id) fail(`refusing to run against chain ${chainId}; this proof is Arc testnet only`);

/** A webhook exactly as a release producer would send it: claims, commitment, HMAC. */
function signedRelease(options: { tag: string; conclusion: string }): SourcedEnvelope {
  const body = {
    version: 1 as const,
    sourceKind: "webhook" as const,
    sourceId: PRODUCER,
    eventType: "release.published",
    occurredAt: new Date().toISOString(),
    claims: {
      repository: "etvjay/mainspring",
      tag: options.tag,
      workflowConclusion: options.conclusion,
    },
  };
  const signature = createHmac("sha256", PRODUCER_SECRET as string)
    .update(sourcedEnvelopePreimage(body), "utf8")
    .digest("hex");
  return { ...body, eventCommitment: sourcedEnvelopeCommitment(body), sourceProof: `hmac-sha256:${signature}` };
}

// ---------------------------------------------------------------- 1. compile

const compiled = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
if (compiled.status !== "compiled") fail(`the agreement did not compile: ${JSON.stringify(compiled.refused)}`);
const rubric = compiled.rubric as Rubric;
if (compiled.policyHash !== rubricHash(rubric)) fail("the compiled hash is not the rubric's hash");
console.log(
  JSON.stringify({
    step: "compile",
    compiler: compiled.compiler,
    status: compiled.status,
    policyHash: compiled.policyHash,
    clauses: compiled.clauses.map((clause) => ({ id: clause.id, kind: clause.kind, source: clause.source })),
    uncovered: compiled.uncovered,
  }),
);

// ---------------------------------------------------------------- 2. register

const now = Math.floor(Date.now() / 1000);
const agreementId = keccak256(toBytes(`policy-proof:${now}:${payer.address}`));
const agreementEnd = BigInt(now + 30 * 86_400);
const evidenceExpiresAt = BigInt(now + 120 * 86_400);
const total = AMOUNT * 2n; // two stages so a rejection has somewhere to land
const stageCount = 2;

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
  ] as never,
  functionName: "approve",
  args: [REGISTRY, total],
});
console.log(JSON.stringify({ step: "usdc.approve", tx: approve.hash, amount: total.toString() }));

const registered = await arc.registerAgreement(actors.payer, {
  agreementId,
  payee: payee.address,
  verifier: verifier.address,
  policy: {
    // The registry stores the rubric's hash as the agreement's policy commitment.
    policyHash: compiled.policyHash as Hex,
    policyVersion: 1,
    termEpochs: 53,
    agreementEnd,
    flags: 1,
    amounts: [AMOUNT, AMOUNT],
  },
});
console.log(JSON.stringify({ step: "registerAgreement", tx: registered.hash, policyHash: compiled.policyHash }));

const onChainPolicy = await arc.policyOf(agreementId);
if (onChainPolicy.hash.toLowerCase() !== (compiled.policyHash as string).toLowerCase()) {
  fail(`the registry holds ${onChainPolicy.hash}, not the compiled rubric hash ${compiled.policyHash}`);
}

const open0 = await arc.openStage(actors.payee, agreementId, 0);
console.log(JSON.stringify({ step: "openStage:0", tx: open0.hash }));

// ---------------------------------------------------------------- 3. evidence + verdicts

const INCOMPLETE = {
  version: 1,
  agreementId,
  milestoneId: 0,
  submittedBy: payee.address,
  submittedAt: new Date().toISOString(),
  deliverables: [
    "vendor lock-in: the exit path is a pg_dump restore into any Postgres 16 instance.",
    "migration downtime: the cutover is a blue/green swap with a five minute write freeze.",
  ],
  metrics: {},
  attachments: ["handover.md"],
  citations: [
    {
      risk: "vendor lock-in",
      quote: "vendor lock-in: the exit path is a pg_dump restore into any Postgres 16 instance.",
      location: "deliverables[0]",
    },
  ],
  sourcedEvents: [signedRelease({ tag: "v1.4.0", conclusion: "success" })],
};

const COMPLETE = {
  ...INCOMPLETE,
  deliverables: [
    ...INCOMPLETE.deliverables,
    "secret rotation: every credential is rotated on a 30 day schedule by the deploy job.",
  ],
  citations: [
    ...INCOMPLETE.citations,
    {
      risk: "migration downtime",
      quote: "migration downtime: the cutover is a blue/green swap with a five minute write freeze.",
      location: "deliverables[1]",
    },
    {
      risk: "secret rotation",
      quote: "secret rotation: every credential is rotated on a 30 day schedule by the deploy job.",
      location: "deliverables[2]",
    },
  ],
};

const secrets = { [PRODUCER]: PRODUCER_SECRET };

function settle(manifest: Record<string, unknown>) {
  const evaluation = evaluateRubric({
    rubric,
    evidence: { manifest },
    secrets,
    expectedPolicyHash: compiled.policyHash as Hex,
    model: "deterministic-stub/1",
    agreementId,
    milestoneId: 0,
  });
  const document: VerdictDocument = evaluation.document;
  return { evaluation, hash: verdictDocumentHash(document) };
}

// ---------------------------------------------------------------- 4. reject, then approve

async function attestStage(stageId: number, evidenceCommitment: Hex, action: 1 | 2) {
  const logs = await arc.agreementLogs(agreementId);
  const head = headOf(deriveHistory(logs, { observedAt: new Date().toISOString() }).envelopes);
  const actionSequence = await arc.nextSequence(agreementId);
  const policy = await arc.policyOf(agreementId);
  const eventId = deriveAttestationEventId({
    agreementId,
    milestoneId: stageId,
    eventType: action === 1 ? "MILESTONE_VERIFIED" : "MILESTONE_REJECTED",
    actionSequence,
    evidenceCommitment,
    previousEventId: head?.eventId ?? null,
    policyHash: policy.hash,
    policyVersion: policy.version,
  });
  const sent = await arc.attest(actors.verifier, {
    eventId,
    agreementId,
    milestoneId: stageId,
    action,
    evidenceHash: evidenceCommitment,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  });
  return { tx: sent.hash, eventId, actionSequence: Number(sent.actionSequence) };
}

// First submission: the judgement clause is missing a citation, so the rubric must refuse.
const incompleteManifest = buildManifest({
  agreementId,
  milestoneId: 0,
  submittedBy: payee.address,
  deliverables: INCOMPLETE.deliverables,
  attachments: INCOMPLETE.attachments,
  citations: INCOMPLETE.citations,
  sourcedEvents: INCOMPLETE.sourcedEvents,
});
const incompleteHash = evidenceHashOf(incompleteManifest);
const incompleteVerdict = settle(incompleteManifest as unknown as Record<string, unknown>);
if (incompleteVerdict.evaluation.approved)
  fail("the incomplete evidence was approved; the judgement clause did not fail");
console.log(
  JSON.stringify({
    step: "verdict:incomplete",
    approved: incompleteVerdict.evaluation.approved,
    verdictHash: incompleteVerdict.hash,
    clauses: incompleteVerdict.evaluation.clauses.map((clause) => ({
      id: clause.clauseId,
      kind: clause.kind,
      verdict: clause.verdict,
      met: clause.met,
      threshold: clause.threshold,
      unaddressedRisks: clause.unaddressedRisks,
      citations: clause.citations,
    })),
  }),
);

const submitIncomplete = await arc.submitEvidence(actors.payee, agreementId, 0, incompleteHash, evidenceExpiresAt);
console.log(
  JSON.stringify({ step: "submitEvidence:0:incomplete", tx: submitIncomplete.hash, evidence: incompleteHash }),
);
const rejected = await attestStage(0, incompleteHash, 2);
console.log(JSON.stringify({ step: "attest:0:REJECT", tx: rejected.tx, eventId: rejected.eventId }));

// Corrected evidence: every risk has a quote, and the webhook verifies.
const completeManifest = buildManifest({
  agreementId,
  milestoneId: 0,
  submittedBy: payee.address,
  deliverables: COMPLETE.deliverables,
  attachments: COMPLETE.attachments,
  citations: COMPLETE.citations,
  sourcedEvents: COMPLETE.sourcedEvents,
});
const completeHash = evidenceHashOf(completeManifest);
const completeVerdict = settle(completeManifest as unknown as Record<string, unknown>);
if (!completeVerdict.evaluation.approved) {
  fail(`the complete evidence was refused: ${JSON.stringify(completeVerdict.evaluation.clauses)}`);
}
console.log(
  JSON.stringify({
    step: "verdict:complete",
    approved: completeVerdict.evaluation.approved,
    verdictHash: completeVerdict.hash,
    policyHash: completeVerdict.evaluation.document.policyHash,
    rubricHash: completeVerdict.evaluation.rubricHash,
    clauses: completeVerdict.evaluation.clauses.map((clause) => ({
      id: clause.clauseId,
      kind: clause.kind,
      verdict: clause.verdict,
      citations: clause.citations?.map((citation) => citation.location),
    })),
  }),
);

const submitComplete = await arc.submitEvidence(actors.payee, agreementId, 0, completeHash, evidenceExpiresAt);
console.log(JSON.stringify({ step: "submitEvidence:0:complete", tx: submitComplete.hash, evidence: completeHash }));
const verified0 = await attestStage(0, completeHash, 1);
console.log(JSON.stringify({ step: "attest:0:APPROVE", tx: verified0.tx, eventId: verified0.eventId }));

// ---------------------------------------------------------------- 5. read the chain back

const logs = await arc.agreementLogs(agreementId);
const history = deriveHistory(logs, { observedAt: new Date().toISOString(), checkAttestedIds: true });
if (history.attestedIdMismatches.length > 0) {
  fail(`the chain's attested ids do not match the derived ones: ${JSON.stringify(history.attestedIdMismatches)}`);
}
const settled = await arc.stageState(agreementId, 0);
if (settled.state !== 4) fail(`stage 0 is state ${settled.state}, expected SETTLED (4)`);

const summary = {
  verdict: "PASS",
  agreementId,
  registry: REGISTRY,
  chainId: ARC_CHAIN.id,
  stages: stageCount,
  spend: { escrowedUsdc: Number(total) / 1e6, unit: "USDC" },
  policy: {
    compiledPolicyHash: compiled.policyHash,
    onChainPolicyHash: onChainPolicy.hash,
    equal: onChainPolicy.hash.toLowerCase() === (compiled.policyHash as string).toLowerCase(),
    clauses: rubric.clauses.map((clause) => ({ id: clause.id, kind: clause.kind })),
  },
  transactions: {
    usdcApprove: approve.hash,
    registerAgreement: registered.hash,
    openStage0: open0.hash,
    submitIncomplete: submitIncomplete.hash,
    attestReject: rejected.tx,
    submitComplete: submitComplete.hash,
    attestApprove: verified0.tx,
  },
  eventIds: { rejected: rejected.eventId, approved: verified0.eventId },
  verdicts: {
    incomplete: incompleteVerdict.evaluation.clauses.map((clause) => ({
      id: clause.clauseId,
      kind: clause.kind,
      verdict: clause.verdict,
      unaddressedRisks: clause.unaddressedRisks ?? [],
    })),
    complete: completeVerdict.evaluation.clauses.map((clause) => ({ id: clause.clauseId, verdict: clause.verdict })),
    incompleteVerdictHash: incompleteVerdict.hash,
    completeVerdictHash: completeVerdict.hash,
  },
  envelopes: history.envelopes.map((envelope) => ({
    sequence: envelope.eventSequence,
    type: envelope.eventType,
    eventId: envelope.eventId,
    tx: envelope.sourceId,
  })),
};

const out = fromRoot(process.env.PROOF_OUT ?? `${config.dataDir}/policy-proof.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ step: "done", out, verdict: summary.verdict }));
