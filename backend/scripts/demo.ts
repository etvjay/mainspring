// Two-stage demo against real Arc + Walrus, signed end to end by the parties' own keys.
import { makeClient } from "./client.ts";

const client = makeClient();
const log = (step: string, extra: unknown) => console.log(JSON.stringify({ step, ...(extra as object) }));

const draft = await client.draft({
  title: "Demo: website redesign",
  amounts: ["1", "1"],
  releaseOnApproval: true,
  rule: {
    all: [
      { field: "metrics.testsPassing", op: ">=", value: 10 },
      { field: "deliverables", op: "not-empty" },
    ],
  },
});
const agreementId = draft.agreementId;

const registered = await client.register(draft);
log("agreement", {
  id: agreementId,
  registerTx: registered.hash,
  gasUsed: registered.gasUsed,
  approveTx: registered.approveHash ?? null,
  signer: client.accounts.payer,
});

const opened0 = await client.open(agreementId, 0);
log("open0", { tx: opened0.hash, gasUsed: opened0.gasUsed, signer: client.accounts.payee });

const ev0 = await client.evidence(agreementId, 0, {
  version: 1,
  agreementId,
  milestoneId: 0,
  deliverables: ["Wireframes", "Design system tokens"],
  metrics: { testsPassing: 12, pagesDelivered: 6 },
  submittedBy: client.accounts.payee,
  submittedAt: new Date().toISOString(),
});
const submitted0 = await client.submit(agreementId, 0, ev0.evidenceHash, ev0.evidenceExpiresAt);
log("evidence0", {
  blobId: ev0.blobId,
  ciphertextBytes: ev0.ciphertextBytes,
  evidenceHash: ev0.evidenceHash,
  submitTx: submitted0.hash,
  gasUsed: submitted0.gasUsed,
});

const v0 = await client.attest(agreementId, 0);
log("verify0", {
  approved: v0.approved,
  tx: v0.hash,
  gasUsed: v0.gasUsed,
  actionSequence: Number(v0.actionSequence),
  decryptMs: v0.decryptMs,
  signer: client.accounts.verifier,
});

const opened1 = await client.open(agreementId, 1);
log("open1", { tx: opened1.hash, gasUsed: opened1.gasUsed });

const ev1 = await client.evidence(agreementId, 1, {
  version: 1,
  agreementId,
  milestoneId: 1,
  deliverables: ["Launch"],
  metrics: { testsPassing: 3, pagesDelivered: 2 },
  submittedBy: client.accounts.payee,
  submittedAt: new Date().toISOString(),
});
await client.submit(agreementId, 1, ev1.evidenceHash, ev1.evidenceExpiresAt);

const v1 = await client.attest(agreementId, 1);
log("verify1", {
  approved: v1.approved,
  tx: v1.hash,
  gasUsed: v1.gasUsed,
  actionSequence: Number(v1.actionSequence),
});

const withdrawn = await client.withdraw();
log("withdraw", { tx: withdrawn.hash, gasUsed: withdrawn.gasUsed, signer: client.accounts.payee });

const receipts = await client.call<{ count: number }>("GET", "/api/receipts");
log("receipts", { count: receipts.json.count });
const final = await client.call<{ status: string; milestones: Array<{ state: string }> }>(
  "GET",
  `/api/agreements/${agreementId}`,
);
log("final", { status: final.json.status, milestones: final.json.milestones.map((m) => m.state) });
