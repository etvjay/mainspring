/**
 * Live proof: one agreement through draft → register → open → evidence → submit → evaluate,
 * against the real Arc testnet, with the local service doing every Seal/Walrus/Arc read.
 *
 * The point: `POST /api/agreements/:id/milestones/0/evaluate` must answer 200 with typed data —
 * the exact call that returned 500 when its log read was unbounded, because the chain had grown past
 * the public RPC's `eth_getLogs` range cap.
 *
 *   BASE=… SUI_KEY_FILE=… API_TOKEN=… node --experimental-transform-types backend/scripts/prove-live-evaluate.ts
 *
 * It spends 0.005 USDC of testnet escrow per run and leaves the agreement at SUBMITTED.
 */
import { makeClient } from "./client.ts";

const client = makeClient();
const log = (step: string, extra: unknown) => console.log(JSON.stringify({ step, ...(extra as object) }));

const draft = await client.draft({
  title: "Live proof: evaluate survives the log-range cap",
  amounts: ["0.005"],
  releaseOnApproval: true,
  rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 1 }] },
});
const agreementId = draft.agreementId;
log("drafted", { agreementId, policyObjectId: draft.artifacts.policyObjectId });

const registered = await client.register(draft);
log("registered", { tx: registered.hash, approveTx: registered.approveHash ?? null });

const opened = await client.open(agreementId, 0);
log("opened", { tx: opened.hash });

const ev = await client.evidence(agreementId, 0, {
  version: 1,
  agreementId,
  milestoneId: 0,
  deliverables: ["range-cap fix"],
  metrics: { testsPassing: 12 },
  submittedBy: client.accounts.payee,
  submittedAt: new Date().toISOString(),
});
log("evidence", { blobId: ev.blobId, evidenceHash: ev.evidenceHash, bytes: ev.ciphertextBytes });

const submitted = await client.submit(agreementId, 0, ev.evidenceHash, ev.evidenceExpiresAt);
log("submitted", { tx: submitted.hash });

// The call that used to 500.
const started = Date.now();
const evaluated = await client.evaluate(agreementId, 0);
log("evaluated", {
  status: "200",
  ms: Date.now() - started,
  approved: evaluated.approved,
  action: evaluated.action,
  eventId: evaluated.attestation.eventId,
  actionSequence: evaluated.attestation.actionSequence,
  policyHash: evaluated.attestation.policyHash,
  conditions: evaluated.rule.conditions,
  decryptMs: evaluated.timings.decryptAndEvaluateMs,
});

// §5 envelope history for the same agreement.
const events = await client.call<{ count: number; verified: boolean; head: string }>(
  "GET",
  `/api/agreements/${agreementId}/events?sync=1`,
);
log("events", { count: events.json.count, verified: events.json.verified, head: events.json.head });

const again = await client.call<{ ms: number }>("POST", `/api/agreements/${agreementId}/milestones/0/evaluate`);
log("evaluate-again", { status: "200", note: "second call for the same agreement", ms: again.ms });

console.log(JSON.stringify({ agreementId, blobId: ev.blobId, submitTx: submitted.hash }));
