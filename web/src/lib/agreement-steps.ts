/**
 * The live agreement view's seven phases, as data.
 *
 * Each phase carries its own explanation: what it does, who acts, what was stored where, and what to
 * do next. The numbers and transactions come from `watchFrames`, so the recorded playback and the
 * live agreement view can never disagree about what a run contained.
 */
import { type WatchFact, type WatchRun, watchFrames } from "../content/watch-demo";

export type AgreementPhaseId =
  | "register"
  | "deposit"
  | "pack"
  | "accept"
  | "open"
  | "evidence"
  | "juror"
  | "signature"
  | "settle";

export interface AgreementStep {
  id: AgreementPhaseId;
  label: string;
  title: string;
  actor: string;
  actorRole: "payer" | "payee" | "juror" | "verifier" | "arc";
  status: "done" | "pending" | "partial";
  what: string;
  who: string;
  stored: string;
  next: string;
  facts: WatchFact[];
}

const COPY: Record<AgreementPhaseId, { what: string; who: string; stored: string; next: string }> = {
  register: {
    what: "The clause, both parties and the policy hash are registered together. The policy hash freezes the exact text the juror will grade.",
    who: "The payer signs the registration and is the only account that can fund this agreement.",
    stored: "On Arc: the agreement id, payer, payee, verifier, policy hash and stage amounts. The clause text itself is not stored on chain.",
    next: "The escrow is funded by that same call. The payee then opens the stage.",
  },
  deposit: {
    what: "The escrow moves from the payer into the registry. It is not a balance either party can spend.",
    who: "The payer's USDC, pulled by the registration call.",
    stored: "Held by the registry contract. Only a verifier-signed grade can release it.",
    next: "With money locked, the payee starts the work.",
  },
  pack: {
    what: "The original clause, the compiled policy and the evidence are each hashed, folded into one pack hash, and stored. The pack hash is committed on Arc, so the chain leads to every document.",
    who: "The service pins the documents and the payer commits the pack hash. Neither can substitute a different document afterwards without changing the hash.",
    stored: "The documents themselves live in storage, addressable by their own hashes. Arc holds one pack hash and the policy hash it already froze.",
    next: "A reader with the pack hash can fetch the exact text the parties signed, which is what makes the agreement traceable rather than only attested.",
  },
  accept: {
    what: "The counterparty reads the agreement and the evidence rule, then signs the terms hash the payer registered. The signature is their own transaction, not a checkbox the payer sets.",
    who: "The payee, whose address the registry checks. A payer cannot sign for them, and an outsider cannot sign at all.",
    stored: "The acceptance time and the signed terms hash on Arc, plus the transaction. Until it lands, every payee action reverts.",
    next: "With the terms signed, the work can start: the payee opens the stage.",
  },
  open: {
    what: "The payee opens the stage. Starting work is a signed act by the payee, not a setting the payer toggles.",
    who: "The payee, whose address the registry checks.",
    stored: "The stage state on Arc, moved from LOCKED to OPEN.",
    next: "The payee submits evidence against the clause.",
  },
  evidence: {
    what: "The payee commits a fingerprint of the evidence. Anyone can check that the text the juror read is the text that was committed.",
    who: "The payee submits. The juror reads only what was submitted.",
    stored: "The evidence hash on Arc. The encrypted file goes to Walrus, and while testnet writes are down this step reports pending with its reason.",
    next: "The juror grades the evidence against the clause.",
  },
  juror: {
    what: "The juror grades the evidence against the clause and returns a share of the escrow, not a pass or a fail. Every finding quotes the line it relied on.",
    who: "The juror model, acting for the verifier named in the agreement.",
    stored: "The rationale stays off chain. Only its hash goes into the signed attestation.",
    next: "The verifier signs that grade.",
  },
  signature: {
    what: "The verifier signs one EIP-712 attestation covering the event id, the evidence hash, the release share and the verdict hash.",
    who: "The verifier key. It is a named, trusted oracle: the one place this flow asks you to trust an address.",
    stored: "The signature travels with the settlement transaction; the registry recovers the signer and refuses any other.",
    next: "Arc settles from the signature.",
  },
  settle: {
    what: "One transaction releases the graded share and returns the remainder. Both legs leave escrow in the same call.",
    who: "The registry, acting on the verifier's signature.",
    stored: "A StageReleased event carrying the released amount, the refund, the release share and the verdict hash.",
    next: "The stage is settled. Nothing further is owed on it.",
  },
};

export function agreementSteps(run: WatchRun): AgreementStep[] {
  return watchFrames(run).map((frame) => {
    const copy = COPY[frame.id];
    const label = frame.verb;
    return {
      id: frame.id,
      label,
      title: frame.title,
      actor: frame.actor,
      actorRole: frame.actorRole,
      status: frame.status,
      what: frame.narration,
      who: copy.who,
      stored: copy.stored,
      next: copy.next,
      facts: frame.facts,
    };
  });
}

export interface AgreementSummary {
  escrowUsdc: string;
  releasedUsdc: string;
  refundedUsdc: string;
  releaseBps: number;
  verdictHash: string;
  agreementId: string;
  registry: string;
  explorer: string;
  settleTx: string | null;
  settled: boolean;
}

export function agreementSummary(run: WatchRun): AgreementSummary {
  return {
    escrowUsdc: run.escrowUsdc,
    releasedUsdc: run.releasedUsdc,
    refundedUsdc: run.refundedUsdc,
    releaseBps: run.releaseBps,
    verdictHash: run.verdictHash,
    agreementId: run.agreementId,
    registry: run.registry,
    explorer: run.explorer,
    settleTx: run.txs.settle ?? null,
    settled: run.settled,
  };
}

/** The agreement id in a URL: the query `?id=` or the last segment of `/app/a/<id>`. */
export function agreementIdFromLocation(pathname: string, search: string, base: string): string | null {
  const params = new URLSearchParams(search);
  const fromQuery = params.get("id");
  if (fromQuery && /^0x[0-9a-fA-F]{64}$/.test(fromQuery)) return fromQuery.toLowerCase();
  const root = base.replace(/\/+$/, "");
  const path = root && pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
  const match = /\/app\/a\/(0x[0-9a-fA-F]{64})\/?$/.exec(path);
  return match?.[1] ? match[1].toLowerCase() : null;
}
