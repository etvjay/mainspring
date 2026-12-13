/**
 * The criteria a runner cannot honestly decide. Each becomes a two-minute question with the exact
 * screen to look at, what "yes" looks like, and — where the automated run already produced the
 * fact — the observation that makes the confirmation a formality rather than an investigation.
 */
import type { Criterion, CriterionResult } from "./types.ts";
import type { Flow } from "./e2e.ts";
import type { Context } from "./context.ts";

const STATE = ["NONE", "LOCKED", "OPEN", "SUBMITTED", "SETTLED", "REJECTED"];

interface ChecklistItem {
  id: string;
  question: string;
  look: string;
  yes: string;
  observed?: string;
}

export function buildChecklist(criteria: Criterion[], ctx: Context, flow: Flow): ChecklistItem[] {
  const site = ctx.deployment.site;
  const sandbox = ctx.deployment.tokens.demoAgreementId;
  const stage0 = flow.stages.find((s) => s.stage === 0);
  const stage1 = flow.stages.find((s) => s.stage === 1);

  const items: Record<string, ChecklistItem> = {
    P1: {
      id: "P1",
      question: "Did two distinct parties create and authorize one agreement?",
      look: `Open ${site}app/agreements/ and the agreement view; read the parties card, then the agreement's events.`,
      yes: "Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier.",
      observed: flow.ran
        ? `runner drafted an agreement through the API, registered it with the payer key (tx ${flow.registerTx.slice(0, 12)}…), and the verifier key signed the attestation that settled stage 0`
        : undefined,
    },
    P5: {
      id: "P5",
      question: "Did the client fund escrow on Arc before any evidence existed?",
      look: `Open ${ctx.deployment.explorer}/address/${ctx.deployment.registry} and look at the token transfers around the registration tx, or read registry USDC balance before/after.`,
      yes: "The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement.",
      observed: flow.ran ? `registry USDC balance ${flow.payerEscrowBefore} -> ${flow.payerEscrowAfter} (delta ${flow.escrowBalanceDelta}) on registration` : undefined,
    },
    P6: {
      id: "P6",
      question: "Did the contractor submit stage evidence, and did its commitment land on chain?",
      look: `Open the agreement view and its stage timeline; the EvidenceSubmitted step carries a tx link.`,
      yes: "The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown.",
      observed: flow.ran && stage0 ? `stage 0 went ${STATE[stage0.stateAfterOpen]} -> ${STATE[stage0.stateAfterSubmit]} with evidence hash ${stage0.evidenceHash.slice(0, 14)}…` : undefined,
    },
    P8: {
      id: "P8",
      question: "Did the authorized verifier decrypt the evidence and evaluate the policy?",
      look: `Open the agreement's verify surface and run the evaluation as the verifier.`,
      yes: "The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked.",
      observed: flow.ran ? "the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed" : undefined,
    },
    P11: {
      id: "P11",
      question: "Did the payee receive exactly the stage amount?",
      look: "Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta.",
      yes: "Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas.",
      observed: flow.ran ? `pendingWithdrawals(payee) after approval = ${flow.pendingAfterStage0} (stage amount ${stage0?.amount}); withdrawal value = ${flow.payeeNativeDeltaTxn1}` : undefined,
    },
    P15: {
      id: "P15",
      question: "Did a second full cycle run and reach a terminal state?",
      look: `Find an agreement with two or more stages on ${ctx.deployment.explorer}/address/${ctx.deployment.registry} and read its second stage's state.`,
      yes: "A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.",
      observed: flow.ran && stage1 ? `stage 1 went ${STATE[stage1.stateAfterSubmit]} -> ${STATE[stage1.stateAfterAttest]} from the same deployment and flow` : undefined,
    },
    S6: {
      id: "S6",
      question: "Does the product say plainly what is public on a public chain?",
      look: `Open ${site}app/ and an agreement page; find the sentence about what an observer can see on a public chain.`,
      yes: "The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.",
    },
    E2: {
      id: "E2",
      question: "Is every simulated surface labelled simulated?",
      look: "Run the console with no wallet connected and look for 'simulated' on the write affordances and the tx dialog.",
      yes: "Simulated writes, simulated signatures and sample data are all visibly marked; nothing invented is presented as live.",
    },
    E5: {
      id: "E5",
      question: "Is evidence risk visible — blob id, expiry and countdown?",
      look: `Open an agreement page and find the evidence card: blob id, storage network and hash.`,
      yes: "The stage shows the blob id, the retention expiry, and a countdown or 'expired' state; a judge can tell when the evidence lapses.",
    },
  };

  return criteria.filter((c) => !c.auto).map((c) => items[c.id] ?? { id: c.id, question: c.text, look: "Not scripted — read the criterion and the running app.", yes: "You can demonstrate the behaviour live." });
}

export function needsHuman(criteria: Criterion[], ctx: Context, flow: Flow): CriterionResult[] {
  const checklist = buildChecklist(criteria, ctx, flow);
  return criteria
    .filter((c) => !c.auto)
    .map((c) => ({
      id: c.id,
      group: c.group,
      text: c.text,
      check: c.check,
      auto: false,
      verdict: "needs-human" as const,
      durationMs: 0,
      evidence: checklist.filter((i) => i.id === c.id).map((i) => `${i.question} Look: ${i.look} Yes: ${i.yes}${i.observed ? ` Runner already observed: ${i.observed}` : ""}`),
      observed: checklist.find((i) => i.id === c.id)?.observed,
    }));
}

export function checklistMarkdown(criteria: Criterion[], ctx: Context, flow: Flow): string {
  const items = buildChecklist(criteria, ctx, flow);
  return items
    .map(
      (item, index) =>
        `**${index + 1}. ${item.id} — ${item.question}**\n` +
        `- Look: ${item.look}\n` +
        `- YES when: ${item.yes}\n` +
        (item.observed ? `- Already observed by the runner: ${item.observed}\n` : ""),
    )
    .join("\n");
}
