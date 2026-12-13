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
  agreement: {
    intro:
      "Write the agreement the way you would say it to the other person, or paste one you already wrote together. This is the first step, and everything else follows from it.",
    what: "The text you write here is what the other party reads and signs, and what the juror grades the evidence against.",
    who: "The payer writes it. The counterparty reads it before signing, and signs the exact text; nothing is registered until it is ready.",
    where: "The text is hashed into the policy hash the registry stores on Arc, and the full text is pinned to storage so it stays readable. Arc never holds the prose itself.",
    failure:
      "A clause too short to grade is refused before anything is sent. If storage is down, the hash still commits the terms and the pin is reported pending, never faked.",
  },
  parties: {
    intro: "Name the two sides. Your connected wallet pays; the counterparty is the person who signs and does the work.",
    what: "The payer funds the escrow. The counterparty signs the terms, then opens the stage and submits the evidence.",
    who: "The payer registers. The counterparty's signature is what starts the work: until they sign, the registry refuses every action on this agreement.",
    where: "Both addresses become public on Arc. The clause text and the evidence do not: they are pinned to storage, and the evidence is encrypted under the agreement policy where a Seal policy object exists.",
    failure: "An address that is not 0x followed by 40 hex characters is refused before anything is sent.",
  },
  proof: {
    intro: "Say what the counterparty must hand over, then paste the evidence this run should grade.",
    what: "The evidence rule becomes part of the agreement, so the juror grades against the rule the agreement states, not one it invents.",
    who: "The counterparty submits. The juror reads only what was submitted, and cites the lines it relied on.",
    where: "Only the evidence hash is committed on Arc. The stored copy is encrypted when the agreement has a Seal policy object, and the artifact reports separately whether the bytes it stored were a ciphertext.",
    failure:
      "Walrus testnet writes are failing, so the storage leg is shown as pending with its reason while the commitment on Arc stays real.",
  },
  escrow: {
    intro: "Set the amount the juror can release, and the date you are working to.",
    what: "The escrow is the money in dispute. The juror's grade decides how much of it is released and how much returns.",
    who: "The payer funds it. The counterparty's signature and the verifier's attestation decide the split.",
    where: "USDC is held by the registry on Arc. The escrow and the deadline are both written into the agreement at registration.",
    failure: "A run over 0.05 USDC is refused. A refused proof pays nothing and reopens the stage for another submission.",
  },
  review: {
    intro: "Read back the exact text the other party will sign, then register it.",
    what: "Registering freezes the terms and moves the escrow into the registry. The agreement then waits for the counterparty's signature.",
    who: "The payer registers and funds. The counterparty signs next, from the agreement page; only then does anything start.",
    where: "Arc holds the escrow, the addresses, the policy hash and the pack hash. Storage holds the clause, the compiled policy and the evidence.",
    failure: "If registration fails you get its error and nothing is left half done. A registered agreement that nobody signs simply stays at LOCKED.",
  },
};
