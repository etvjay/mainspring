// Proof that one deployment serves more than the milestone application: a single-stage invoice that
// settles in full, and an evidence-only agreement that records a decision without releasing escrow.
// Both are signed by the parties' own keys, exactly as the console does it.
import { makeClient } from "./client.ts";

const client = makeClient();
const log = (step: string, extra: unknown) => console.log(JSON.stringify({ step, ...(extra as object) }));

const run = async (body: Record<string, unknown>, deliverables: string[], testsPassing: number) => {
  const draft = await client.draft(body);
  await client.register(draft);
  await client.open(draft.agreementId, 0);
  const ev = await client.evidence(draft.agreementId, 0, {
    version: 1,
    agreementId: draft.agreementId,
    milestoneId: 0,
    deliverables,
    metrics: { testsPassing },
    submittedBy: client.accounts.payee,
    submittedAt: new Date().toISOString(),
  });
  await client.submit(draft.agreementId, 0, ev.evidenceHash, ev.evidenceExpiresAt);
  const attested = await client.attest(draft.agreementId, 0);
  return { draft, attested };
};

// 1. One-shot invoice: one stage, the whole amount, released on approval.
const invoice = await run(
  {
    title: "Invoice: January retainer",
    amounts: ["1"],
    releaseOnApproval: true,
    rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 1 }] },
  },
  ["Retainer hours: 42"],
  5,
);
log("invoice-created", { agreementId: invoice.draft.agreementId, totalEscrow: invoice.draft.artifacts.totalEscrow });
log("invoice-decision", {
  approved: invoice.attested.approved,
  gasUsed: invoice.attested.gasUsed,
  actionSequence: Number(invoice.attested.actionSequence),
});

const withdrawn = await client.withdraw();
log("invoice-withdrawn", { tx: withdrawn.hash, gasUsed: withdrawn.gasUsed });

// 2. Evidence-only agreement: same registry, the policy says an approval records but releases nothing.
const recordOnly = await run(
  {
    title: "SLA: uptime report, no escrow release",
    amounts: ["1"],
    releaseOnApproval: false,
    rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 1 }] },
  },
  ["Monthly uptime: 99.94%"],
  4,
);
log("record-only-decision", {
  approved: recordOnly.attested.approved,
  heldInEscrow: recordOnly.draft.artifacts.totalEscrow,
});

const clock = await client.call<{ epoch: number; secondsToNextEpoch: number; limits: unknown }>(
  "GET",
  "/api/walrus/clock",
);
log("walrus-clock", {
  epoch: clock.json.epoch,
  secondsToNextEpoch: clock.json.secondsToNextEpoch,
  limits: clock.json.limits,
});
