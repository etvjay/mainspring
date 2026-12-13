/**
 * The live agreement view's seven phases, as data.
 *
 * Each phase carries its own explanation: what it does, who acts, what was stored where, and what to
 * do next. The numbers and transactions come from `watchFrames`, so the recorded playback and the
 * live agreement view can never disagree about what a run contained.
 */
import { type WatchFact, type WatchRun, watchFrames } from "../content/watch-demo";
import {
  type ChainAgreement,
  type ChainStage,
  chainEscrowUnits,
  chainIso,
  chainUsdc,
} from "./chain-agreement";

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
  /** `unknown` is a phase the chain cannot answer: not the same claim as "pending". */
  status: "done" | "pending" | "partial" | "unknown";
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

/** The agreement id in a URL: the query `?id=` or the last segment of `/app/a/<id>`. */export function agreementIdFromLocation(pathname: string, search: string, base: string): string | null {
  const params = new URLSearchParams(search);
  const fromQuery = params.get("id");
  if (fromQuery && /^0x[0-9a-fA-F]{64}$/.test(fromQuery)) return fromQuery.toLowerCase();
  const root = base.replace(/\/+$/, "");
  const path = root && pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
  const match = /\/app\/a\/(0x[0-9a-fA-F]{64})\/?$/.exec(path);
  return match?.[1] ? match[1].toLowerCase() : null;
}

const ZERO_HASH = `0x${"0".repeat(64)}`;

const addressFact = (chain: ChainAgreement, label: string, address: string, note?: string): WatchFact => ({
  label,
  value: address,
  kind: "address",
  href: `${chain.explorer}/address/${address}`,
  ...(note ? { note } : {}),
});

const stageFacts = (chain: ChainAgreement): WatchFact[] =>
  chain.stages.map((stage: ChainStage) => ({
    label: `Stage ${stage.id}`,
    value: stage.unknownReason ?? stage.state,
    kind: stage.state === "unknown" ? ("missing" as const) : ("text" as const),
    note:
      stage.state === "submitted" || stage.state === "settled"
        ? `evidence committed${stage.evidenceExpiresAt ? `, retained to ${chainIso(stage.evidenceExpiresAt)}` : ""}`
        : stage.state === "unknown"
          ? "the registry did not report this stage's state"
          : `escrow ${chainUsdc(stage.amountUnits)}`,
  }));

/**
 * The same nine phases, built from what the registry stores instead of from a run record.
 *
 * This is the path a share link takes after the service has forgotten the run. The chain can settle
 * five of the phases honestly: registration, the escrow it holds, the document pack commitment, the
 * countersignature and each stage's state. It cannot name the grade or the transaction that carried
 * it, so those phases are marked `unknown` with the reason rather than shown as pending — a phase is
 * never filled in from where it would have been.
 */
export function chainAgreementSteps(chain: ChainAgreement): AgreementStep[] {
  const escrow = chainEscrowUnits(chain);
  const unknown = chain.stages.filter((stage) => stage.state === "unknown");
  const stagesKnown = unknown.length === 0 && chain.stages.length > 0;
  const opened = chain.stages.filter((stage) => stage.state === "open" || stage.state === "submitted" || stage.state === "settled");
  const submitted = chain.stages.filter((stage) => stage.evidenceHash !== ZERO_HASH);
  const settled = chain.stages.filter((stage) => stage.state === "settled");
  const accepted = chain.acceptedAt === null ? null : chain.acceptedAt > 0;
  const allSettled = chain.stages.length > 0 && settled.length === chain.stages.length;
  const gradeUnknown = "the juror's grade and its signature are not stored on chain; they travelled in the run record, which this service no longer holds";

  const step = (id: AgreementPhaseId, actor: string, actorRole: AgreementStep["actorRole"], title: string, status: AgreementStep["status"], facts: WatchFact[]): AgreementStep => ({
    id,
    label: id === "pack" ? "pin documents" : id === "signature" ? "attest" : id,
    title,
    actor,
    actorRole,
    status,
    what: COPY[id].what,
    who: COPY[id].who,
    stored: COPY[id].stored,
    next: COPY[id].next,
    facts,
  });

  return [
    step("register", "Payer", "payer", "The payer registered the clause and locked the escrow", "done", [
      addressFact(chain, "Payer", chain.payer),
      addressFact(chain, "Payee", chain.payee),
      addressFact(chain, "Verifier", chain.verifier, "the trusted oracle that signs settlements"),
      { label: "Policy hash", value: chain.policyHash, kind: "hash", note: `policy v${chain.policyVersion}, frozen at registration` },
      {
        label: "Registered",
        value: chainIso(chain.createdAt) ?? "unknown",
        kind: chainIso(chain.createdAt) ? "text" : "missing",
        note: "read from the agreement on the registry",
      },
      {
        label: "Agreement end",
        value: chainIso(chain.agreementEnd) ?? "none recorded",
        kind: chainIso(chain.agreementEnd) ? "text" : "missing",
        note: `the deadline the registry enforces, with a ${chain.termEpochs}-epoch retention term`,
      },
    ]),
    step("deposit", "Arc", "arc", "The escrow is held by the registry", escrow > 0n ? "done" : "unknown", [
      { label: "Held", value: chainUsdc(escrow), kind: "amount", note: "the sum of the stage amounts the registry reports" },
      ...chain.stages.map((stage) => ({
        label: `Stage ${stage.id} escrow`,
        value: chainUsdc(stage.amountUnits),
        kind: "amount" as const,
      })),
      addressFact(chain, "Registry", chain.registry),
    ]),
    step(
      "pack",
      "Storage",
      "arc",
      "The agreement's documents are pinned to storage",
      chain.documentPack ? "done" : chain.documentPackUnknownReason ? "unknown" : "pending",
      [
        chain.documentPack
          ? {
              label: "Pack hash",
              value: chain.documentPack,
              kind: "hash",
              note: "committed on Arc; the blob ids it folds together are not in this service's memory",
            }
          : {
              label: "Pack hash",
              value: chain.documentPackUnknownReason ? "unknown" : "not committed",
              kind: "missing",
              note:
                chain.documentPackUnknownReason ??
                "the registry holds no document pack commitment for this agreement",
            },
      ],
    ),
    step(
      "accept",
      "Payee",
      "payee",
      "The counterparty countersigns the registered terms",
      accepted === null ? "unknown" : accepted ? "done" : "pending",
      [
        addressFact(chain, "Must sign", chain.payee, "the agreement's payee"),
        { label: "Terms hash", value: chain.policyHash, kind: "hash", note: "the policy hash the payer registered" },
        accepted
          ? {
              label: "Signed at",
              value: chainIso(chain.acceptedAt) ?? "unknown",
              kind: "text",
              note: "read from acceptedAt on the registry",
            }
          : accepted === null
            ? {
                label: "Acceptance",
                value: "unknown",
                kind: "missing",
                note: `the registry did not answer acceptedAt: ${chain.acceptedAtUnknownReason ?? "no reason given"}`,
              }
            : {
                label: "Acceptance",
                value: "not signed",
                kind: "missing",
                note: "acceptedAt is zero; the registry refuses every payee action until it is set",
              },
      ],
    ),
    step(
      "open",
      "Payee",
      "payee",
      "The payee opens the stage",
      stagesKnown ? (opened.length === chain.stages.length ? "done" : opened.length > 0 ? "partial" : "pending") : "unknown",
      stageFacts(chain),
    ),
    step(
      "evidence",
      "Payee",
      "payee",
      "The payee commits a fingerprint of the evidence",
      stagesKnown
        ? submitted.length === chain.stages.length
          ? "done"
          : submitted.length > 0
            ? "partial"
            : "pending"
        : "unknown",
      chain.stages.map((stage) => ({
        label: `Stage ${stage.id} evidence`,
        value: stage.evidenceHash === ZERO_HASH ? "not submitted" : stage.evidenceHash,
        kind: stage.evidenceHash === ZERO_HASH ? ("missing" as const) : ("hash" as const),
        note:
          stage.evidenceHash === ZERO_HASH
            ? "the registry holds no evidence commitment for this stage"
            : "the commitment on chain; the encrypted file's blob id is not in this service's memory",
      })),
    ),
    step("juror", "Juror", "juror", "The juror grades the evidence against the clause", allSettled ? "partial" : "unknown", [
      {
        label: "Grade",
        value: allSettled ? "executed on chain" : "unknown",
        kind: allSettled ? "text" : "missing",
        note: allSettled
          ? "every stage settled, so a graded attestation was executed; its reasoning and verdict hash are not stored on chain"
          : gradeUnknown,
      },
    ]),
    step("signature", "Verifier", "verifier", "The verifier signs one graded attestation", allSettled ? "partial" : "unknown", [
      {
        label: "Attestation",
        value: allSettled ? "executed on chain" : "unknown",
        kind: allSettled ? "text" : "missing",
        note: allSettled
          ? "the settlement required a signature from the named verifier; the transaction that carried it is not in this service's memory"
          : gradeUnknown,
      },
    ]),
    step(
      "settle",
      "Arc",
      "arc",
      "One transaction releases the graded share and returns the remainder",
      stagesKnown ? (allSettled ? "done" : settled.length > 0 ? "partial" : "pending") : "unknown",
      [
        {
          label: "Settled stages",
          value: chain.settledStages === null ? `${settled.length} of ${chain.stages.length}` : `${chain.settledStages} of ${chain.stages.length}`,
          kind: "text",
          note: chain.settledStages === null ? "counted from the stage states" : "read from settledStages on the registry",
        },
        {
          label: "Completed",
          value: chainIso(chain.completedAt) ?? (allSettled ? "unknown" : "not completed"),
          kind: chainIso(chain.completedAt) ? "text" : "missing",
          note: "the split and its transaction travelled in the run record, which this service no longer holds",
        },
      ],
    ),
  ];
}
