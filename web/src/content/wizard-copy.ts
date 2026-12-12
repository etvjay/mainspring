/**
 * What each wizard step says about itself before it asks for anything.
 *
 * Four questions per step, in the same order every time: what this does, who acts, where it is
 * written, and what happens when it fails. Keeping the words here means the page and the state
 * machine cannot drift apart.
 */
import type { WizardStepId } from "../lib/wizard";

export interface StepExplanation {
  intro: string;
  what: string;
  who: string;
  where: string;
  failure: string;
}

export const STEP_COPY: Record<WizardStepId, StepExplanation> = {
  kind: {
    intro: "Start from a template that already contains a clause worth grading, or from blank.",
    what: "You choose a starting point. Each template is a real clause with a real evidence rule built from the same shape.",
    who: "The payer chooses first. Every field stays editable, so the final words are yours.",
    where: "Nothing is written yet. The template only fills the form.",
    failure: "Nothing can fail here. Switching template replaces the clause text, so choose before you edit.",
  },
  parties: {
    intro: "Name the two sides of the deal. The paying address funds the escrow. The paid address does the work.",
    what: "A payer funds the escrow, a payee submits the evidence, and a verifier signs the juror's grade.",
    who: "On this testnet build the demo's funded wallets sign both sides. Your connected address is recorded as the payer in the agreement text.",
    where: "Both addresses go into the agreement record. The chain stores a hash of the policy, never the clause text itself.",
    failure: "An address that is not 0x followed by 40 hex characters is refused before anything is sent.",
  },
  clause: {
    intro: "Write what counts as done, the way you would say it to a person. The juror grades against this text.",
    what: "The clause becomes the standard the evidence is judged by. Partial work can earn a partial release.",
    who: "The payer writes it. The payee reads it before starting.",
    where: "The clause text is hashed into the policy hash that is registered on Arc. The text itself stays with the service and in the evidence package.",
    failure: "The service refuses a clause over 2000 characters, and a clause too vague to grade is refused by the juror rather than passed.",
  },
  evidence: {
    intro: "Say what the payee must hand over, then paste the evidence this run should grade.",
    what: "The evidence rule becomes part of the clause, so the juror grades against the rule the agreement states.",
    who: "The payee submits. The juror reads only what was submitted, and cites the lines it relied on.",
    where: "The evidence is encrypted with Seal before storage. Only its fingerprint is committed on Arc, and Walrus would hold the ciphertext.",
    failure: "Walrus testnet writes are down, so the storage step is shown as pending with its reason while the commitment on Arc stays real.",
  },
  escrow: {
    intro: "Set the amount the juror can release, and the date you are working to.",
    what: "The escrow is the money in dispute. The juror's grade decides how much of it is released.",
    who: "The payer funds it. The juror's grade and the verifier's signature decide the split.",
    where: "USDC is held by the registry on Arc. The testnet runner registers a one day term, so the date below is written into the clause text and is not enforced on chain.",
    failure: "A run over 0.05 USDC is refused. A refused proof pays nothing and reopens the stage for another submission.",
  },
  review: {
    intro: "Read back the exact text the juror will grade, then run it.",
    what: "One request registers the agreement, funds the escrow, opens the stage, commits the evidence and settles it.",
    who: "The demo's funded testnet wallets sign the transactions. Your wallet proves who you are but is not asked to spend on this build.",
    where: "Arc holds the escrow and settles it. The service writes the juror's verdict into the record, and the storage step reports itself honestly.",
    failure: "If a step fails you get its error and no later step runs. The agreement view names the step that stopped.",
  },
};
