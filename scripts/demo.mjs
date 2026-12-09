// Two-milestone demo driven entirely through the HTTP API, against real Arc + Walrus.
const BASE = process.env.BASE ?? "http://127.0.0.1:4000";
const call = async (method, path, body) => {
  const t = Date.now();
  const res = await fetch(BASE + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return { json, ms: Date.now() - t };
};
const log = (step, extra) => console.log(JSON.stringify({ step, ...extra }));

const agreement = (await call("POST", "/api/agreements", {
  title: "Demo: website redesign",
  milestoneCount: 2,
  amountPerMilestone: "1",
  termEpochs: 53,
  agreementEndDays: 10,
  rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }, { field: "deliverables", op: "not-empty" }] },
})).json;
log("agreement", { id: agreement.agreementId, registry: agreement.tx.register, gasUsed: agreement.tx.gasUsed, seal: agreement.seal.policyObjectId, escrow: agreement.amountPerMilestone });

// milestone 0 — approved path
log("open0", (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/0/open`, {})).json);
const ev0 = (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/0/evidence`, {
  manifest: {
    version: 1,
    agreementId: agreement.agreementId,
    milestoneId: 0,
    deliverables: ["Wireframes", "Design system tokens"],
    metrics: { testsPassing: 12, pagesDelivered: 6 },
    submittedBy: agreement.contractor,
    submittedAt: new Date().toISOString(),
  },
})).json;
log("evidence0", { blobId: ev0.walrus.blobId, blobObject: ev0.walrus.blobObjectId, epochs: [ev0.walrus.registeredEpoch, ev0.walrus.endEpoch], ciphertextBytes: ev0.ciphertextBytes, plaintextBytes: ev0.plaintextBytes, submitTx: ev0.tx.hash, gasUsed: ev0.tx.gasUsed });

const sim0 = (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/0/simulate`, {})).json;
log("simulate0", { approved: sim0.approved, conditions: sim0.rule.conditions });

const v0 = (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/0/verify`, {})).json;
log("verify0", { approved: v0.approved, tx: v0.attestation?.txHash, gasUsed: v0.attestation?.gasUsed, actionSequence: v0.attestation?.actionSequence, decryptMs: v0.timings.decryptAndEvaluateMs });

// milestone 1 — rejected path (below the agreed threshold)
log("open1", (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/1/open`, {})).json);
const ev1 = (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/1/evidence`, {
  manifest: {
    version: 1,
    agreementId: agreement.agreementId,
    milestoneId: 1,
    deliverables: ["Launch"],
    metrics: { testsPassing: 3, pagesDelivered: 2 },
    submittedBy: agreement.contractor,
    submittedAt: new Date().toISOString(),
  },
})).json;
log("evidence1", { blobId: ev1.walrus.blobId, epochs: [ev1.walrus.registeredEpoch, ev1.walrus.endEpoch], submitTx: ev1.tx.hash, gasUsed: ev1.tx.gasUsed });
const v1 = (await call("POST", `/api/agreements/${agreement.agreementId}/milestones/1/verify`, {})).json;
log("verify1", { approved: v1.approved, tx: v1.attestation?.txHash, gasUsed: v1.attestation?.gasUsed, failing: v1.rule.conditions.filter((c) => !c.ok) });

log("withdraw", (await call("POST", `/api/agreements/${agreement.agreementId}/withdraw`, {})).json);
log("receipts", (await call("GET", "/api/receipts")).json.count);
const final = (await call("GET", `/api/agreements/${agreement.agreementId}`)).json;
log("final", { status: final.status, milestones: final.milestones });
