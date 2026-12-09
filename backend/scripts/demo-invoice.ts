// Proof that one deployment serves more than the milestone application: a single-stage invoice
// that settles in full, and an evidence-only agreement that records a decision without paying.
const BASE = process.env.BASE ?? "http://127.0.0.1:4000";

const log = (step: string, extra: unknown) => console.log(JSON.stringify({ step, ...(extra as object) }));

async function call<T = Record<string, unknown>>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${json.error ?? JSON.stringify(json)}`);
  return json;
}

const evidence = (deliverables: string[], testsPassing: number) => ({
  deliverables,
  metrics: { testsPassing },
});

// 1. One-shot invoice: one stage, the whole amount, released on approval.
const invoice = await call<{ agreementId: string }>("POST", "/api/agreements", {
  title: "Invoice: January retainer",
  amounts: ["1"],
  releaseOnApproval: true,
  termEpochs: 53,
  agreementEndDays: 10,
  rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 1 }] },
});
const invoiceId = invoice.agreementId;
log("invoice-created", { agreementId: invoiceId });

const clientSig = await call("POST", `/api/agreements/${invoiceId}/sign`, { role: "client" });
log("invoice-signed", { role: "client", signer: (clientSig as { signer: string }).signer });

await call("POST", `/api/agreements/${invoiceId}/milestones/0/open`);
await call("POST", `/api/agreements/${invoiceId}/milestones/0/evidence`, evidence(["Retainer hours: 42"], 5));
const decision = await call("POST", `/api/milestones/${invoiceId}/decision`, { milestoneId: 0, decision: "approve" });
log("invoice-decision", {
  decision: (decision as { decision: string }).decision,
  gasUsed: (decision as { gasUsed: number }).gasUsed,
  actionSequence: (decision as { actionSequence: number }).actionSequence,
});
const withdraw = await call("POST", `/api/agreements/${invoiceId}/withdraw`);
log("invoice-withdrawn", { tx: (withdraw as { tx: string }).tx, gasUsed: (withdraw as { gasUsed: number }).gasUsed });

// 2. Evidence-only agreement: same registry, policy says approval records but releases nothing.
const recordOnly = await call<{ agreementId: string }>("POST", "/api/agreements", {
  title: "SLA: uptime report, no escrow release",
  amounts: ["1"],
  releaseOnApproval: false,
  termEpochs: 53,
  agreementEndDays: 10,
  rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 1 }] },
});
const recordOnlyId = recordOnly.agreementId;
await call("POST", `/api/agreements/${recordOnlyId}/milestones/0/open`);
await call("POST", `/api/agreements/${recordOnlyId}/milestones/0/evidence`, evidence(["Monthly uptime: 99.94%"], 4));
const recorded = await call("POST", `/api/milestones/${recordOnlyId}/decision`, {
  milestoneId: 0,
  decision: "approve",
});
log("record-only-decision", { decision: (recorded as { decision: string }).decision });

const withdrawAttempt = await fetch(`${BASE}/api/agreements/${recordOnlyId}/withdraw`, { method: "POST" });
log("record-only-withdraw-blocked", {
  status: withdrawAttempt.status,
  body: (await withdrawAttempt.json()) as unknown,
});

const clock = await call("GET", "/api/walrus/clock");
log("walrus-clock", {
  epoch: (clock as { epoch: number }).epoch,
  secondsToNextEpoch: (clock as { secondsToNextEpoch: number }).secondsToNextEpoch,
});
