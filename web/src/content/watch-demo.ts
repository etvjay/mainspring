/**
 * The recorded settlement the watch demo plays, and the shape both sources produce.
 *
 * Two sources, one script. When the service still holds the run in its ledger, the frames are built
 * from that response, including per step transactions and the juror's own words. When it does not,
 * the frames are built from the committed constants below: one settlement that really happened on Arc
 * testnet, whose payout, split, verdict hash and settlement transaction are all public. The frames say
 * which source they came from, and a transaction that was never published is named as missing rather
 * than filled with a plausible hash.
 */

export interface WatchCitation {
  ref: string;
  excerpt: string;
}

/** The payee's countersignature, as the service recorded it. */
export interface WatchAcceptance {
  state: "pending" | "accepted" | "declined" | "unavailable";
  enforced: boolean;
  signer: string;
  termsHash: string;
  at: string | null;
  txHash: string | null;
  reason?: string;
}

/** One artifact of the document pack and whether storage holds it. */
export interface WatchPackArtifact {
  name: "clause" | "policy" | "evidence";
  hash: string;
  status: "stored" | "pending";
  via: string | null;
  blobId: string | null;
  sealed: boolean;
  reason: string | null;
}

export interface WatchPack {
  version: number;
  packHash: string;
  committed: boolean;
  commitTx: string | null;
  commitReason: string | null;
  artifacts: WatchPackArtifact[];
}

export interface WatchTimelineEntry {
  at: string;
  actor: string;
  action: string;
  detail: string;
  txHash?: string;
}

export interface WatchRun {
  source: "service" | "committed";
  agreementId: string;
  runId: string | null;
  chainId: number;
  registry: string;
  explorer: string;
  escrowUsdc: string;
  releasedUsdc: string;
  refundedUsdc: string;
  releaseBps: number;
  verdictHash: string;
  /** False when the juror refused the proof: nothing was paid and the stage reopened. */
  settled: boolean;
  blockNumber: number | null;
  txs: { register?: string; open?: string; submit?: string; settle?: string };
  verdict: { decision: string; rationale: string; citations: WatchCitation[]; model?: string } | null;
  pending: Array<{ step: string; reason: string }>;
  /** The terms the parties are bound by, and who signed them. Null on a record taken before this. */
  clause: string | null;
  payer: string | null;
  payee: string | null;
  termsHash: string | null;
  acceptance: WatchAcceptance | null;
  awaitingAcceptance: boolean;
  awaitingPayeeAction: boolean;
  pack: WatchPack | null;
  timeline: WatchTimelineEntry[];
}

/** READ FROM CHAIN: POST /api/demo/run on 2026-12-12, settled and recorded in the crew's context. */
export const RECORDED_RUN: WatchRun = {
  source: "committed",
  agreementId: "0xe5b24c5b0eccad64ba96ca61cdd9b07563459b66125ea148391b0881d1dcfae7",
  runId: null,
  chainId: 5042002,
  registry: "0x3ec867e583df3e69a266589c965570b0c29be500",
  explorer: "https://explorer.testnet.arc.io",
  escrowUsdc: "0.02",
  releasedUsdc: "0.016666",
  refundedUsdc: "0.003334",
  releaseBps: 8333,
  verdictHash: "0x63d762a5b4954191c89e14e14de9008c59289cafefa2ddb87ab51d06eb4b7818",
  settled: true,
  blockNumber: null,
  txs: {
    settle: "0xbcfd732972ae8dea7571f9e024ab6a65cac34a09e908f00cce9405c8ed542d0f",
  },
  verdict: null,
  pending: [
    {
      step: "store",
      reason: "Walrus testnet writes are unavailable; the evidence was passed inline and its hash committed on Arc",
    },
  ],
  // The recorded settlement predates countersigning: it is a record of what happened, not a template
  // this page fills in. The phases it never had are absent rather than invented.
  clause: null,
  payer: null,
  payee: null,
  termsHash: null,
  acceptance: null,
  awaitingAcceptance: false,
  awaitingPayeeAction: false,
  pack: null,
  timeline: [],
};

interface ApiStep {
  step: string;
  actor: string;
  status: string;
  title: string;
  detail: string;
  txHash?: string;
  data?: Record<string, unknown>;
}

/** The subset of `POST /api/demo/run` (or `GET /api/demo/agreements/:id`) this page reads. */
export interface ApiRun {
  runId?: string;
  chainId: number;
  registry: string;
  explorer: string;
  agreementId: string;
  clause?: string;
  evidenceHash?: string;
  escrowUsdc: string;
  releaseBps: number;
  split: { releasedUsdc: string; refundedUsdc: string };
  verdict?: {
    decision: string;
    rationale: string;
    citations: Array<{ ref: string; excerpt: string }>;
    model?: string;
  };
  verdictHash?: string | null;
  settled?: boolean;
  steps?: ApiStep[];
  pending?: Array<{ step: string; reason: string }>;
  actors?: { payer: string; payee: string; verifier: string };
  termsHash?: string;
  acceptance?: WatchAcceptance;
  awaitingAcceptance?: boolean;
  awaitingPayeeAction?: boolean;
  pack?: WatchPack;
  timeline?: WatchTimelineEntry[];
}

const str = (value: unknown): string | undefined =>
  typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value) ? value : undefined;

const num = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

/** Turn a service run into the same shape as the committed record. */
export function watchRunFromApi(run: ApiRun): WatchRun {
  const step = (id: string) => run.steps?.find((entry) => entry.step === id);
  const register = step("register")?.data ?? {};
  const settle = step("settle")?.data ?? {};
  return {
    source: "service",
    agreementId: run.agreementId,
    runId: run.runId ?? null,
    chainId: run.chainId,
    registry: run.registry,
    explorer: run.explorer,
    escrowUsdc: run.escrowUsdc,
    releasedUsdc: run.split.releasedUsdc,
    refundedUsdc: run.split.refundedUsdc,
    releaseBps: run.releaseBps,
    verdictHash: run.verdictHash ?? "",
    settled: run.settled ?? true,
    blockNumber: num(settle.blockNumber) ?? num(register.blockNumber) ?? null,
    txs: {
      ...(str(register.registerTx) ? { register: str(register.registerTx) } : {}),
      ...(str(step("open")?.txHash) ? { open: str(step("open")?.txHash) } : {}),
      ...(str(step("submit")?.txHash) ? { submit: str(step("submit")?.txHash) } : {}),
      ...(str(settle.settleTx) ? { settle: str(settle.settleTx) } : {}),
    },
    verdict: run.verdict
      ? {
          decision: run.verdict.decision,
          rationale: run.verdict.rationale,
          citations: run.verdict.citations,
          ...(run.verdict.model ? { model: run.verdict.model } : {}),
        }
      : null,
    pending: run.pending ?? [],
    clause: run.clause ?? null,
    payer: run.actors?.payer ?? null,
    payee: run.actors?.payee ?? null,
    termsHash: run.termsHash ?? null,
    acceptance: run.acceptance ?? null,
    awaitingAcceptance: run.awaitingAcceptance === true,
    awaitingPayeeAction: run.awaitingPayeeAction === true,
    pack: run.pack ?? null,
    timeline: run.timeline ?? [],
  };
}

export interface WatchFact {
  label: string;
  value: string;
  kind: "tx" | "hash" | "address" | "amount" | "text" | "block" | "missing";
  href?: string;
  note?: string;
}

export interface WatchFrame {
  id: "register" | "deposit" | "pack" | "accept" | "open" | "evidence" | "juror" | "signature" | "settle";
  verb: string;
  title: string;
  actor: string;
  actorRole: "payer" | "payee" | "juror" | "verifier" | "arc";
  status: "done" | "pending" | "partial";
  narration: string;
  facts: WatchFact[];
}

const txHref = (run: WatchRun, hash: string): string => `${run.explorer}/tx/${hash}`;
const addressHref = (run: WatchRun, address: string): string => `${run.explorer}/address/${address}`;

const txFact = (run: WatchRun, label: string, hash: string | undefined, note?: string): WatchFact =>
  hash
    ? { label, value: hash, kind: "tx", href: txHref(run, hash), ...(note ? { note } : {}) }
    : {
        label,
        value: "not published for this run",
        kind: "missing",
        note: "the settlement record names the agreement and the payout, not this step's transaction id",
      };

const money = (value: string): string => `${value} USDC`;
const percent = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/** The seven frames, in the order the chain enforces them. */
export function watchFrames(run: WatchRun): WatchFrame[] {
  const storePending = run.pending.find((entry) => entry.step === "store");
  const verdict = run.verdict;
  /**
   * Nothing after the countersignature can be shown as having happened before it did. A registry that
   * does not enforce acceptance counts as started: those runs really did proceed.
   */
  const signed =
    run.acceptance === null || run.acceptance.state === "accepted" || run.acceptance.state === "unavailable";
  const pack = run.pack;
  const packStored = pack ? pack.artifacts.filter((artifact) => artifact.status === "stored") : [];
  const packPending = pack ? pack.artifacts.filter((artifact) => artifact.status === "pending") : [];
  return [
    {
      id: "register",
      verb: "register",
      title: "The payer registers the clause and locks the escrow",
      actor: "Payer",
      actorRole: "payer",
      status: "done",
      narration: `The clause becomes a one stage agreement with a fixed policy hash, and ${money(
        run.escrowUsdc,
      )} moves from the payer into the registry's escrow in the same transaction. From this moment the registry, not a server, decides what the stage may do next.`,
      facts: [
        txFact(run, "Register tx", run.txs.register),
        { label: "Agreement id", value: run.agreementId, kind: "hash", note: "bytes32, hashed from the parties, the clause and a nonce" },
        { label: "Escrow", value: money(run.escrowUsdc), kind: "amount", note: "one stage" },
      ],
    },
    {
      id: "deposit",
      verb: "deposit",
      title: "The escrow is held by the registry",
      actor: "Arc",
      actorRole: "arc",
      status: "done",
      narration: `The payout the juror can reach is ${money(
        run.escrowUsdc,
      )}, held by the registry at ${run.registry.slice(0, 10)}…${run.registry.slice(-4)} on chain ${run.chainId}. Neither party can pull it out unilaterally; a release needs the verifier's signature over a grade.`,
      facts: [
        { label: "Registry", value: run.registry, kind: "address", href: addressHref(run, run.registry) },
        { label: "Chain", value: String(run.chainId), kind: "text", note: "Arc testnet" },
        { label: "Held", value: money(run.escrowUsdc), kind: "amount" },
      ],
    },
    {
      id: "pack",
      verb: "pin documents",
      title: "The agreement's documents are pinned to storage",
      actor: "Storage",
      actorRole: "arc",
      status: pack ? (packStored.length === pack.artifacts.length && pack.committed ? "done" : "partial") : "pending",
      narration: pack
        ? `The clause text, the compiled policy and the evidence each get their own hash, and the three fold into one pack hash. ${packStored.length} of ${pack.artifacts.length} artifacts are stored.${
            pack.committed
              ? " The pack hash is committed on Arc, so the chain reaches every document."
              : ` The pack hash is not on chain yet: ${pack.commitReason ?? "unknown"}`
          }`
        : "This record predates the document pack: it names the clause hash inside the policy, but the clause text itself was never pinned.",
      facts: pack
        ? [
            {
              label: "Pack hash",
              value: pack.packHash,
              kind: "hash",
              note: pack.committed ? "committed on Arc" : "not committed",
            },
            ...(pack.commitTx
              ? [{ label: "Pack tx", value: pack.commitTx, kind: "tx" as const, href: txHref(run, pack.commitTx) }]
              : []),
            ...pack.artifacts.map((artifact) => ({
              label: `${artifact.name}${artifact.sealed ? " (sealed)" : ""}`,
              value:
                artifact.status === "stored"
                  ? (artifact.blobId ?? "stored")
                  : `pending: ${artifact.reason ?? "no reason reported"}`,
              kind: artifact.status === "stored" ? ("hash" as const) : ("missing" as const),
              note: artifact.via ? `via ${artifact.via}` : undefined,
            })),
          ]
        : [{ label: "Document pack", value: "not part of this record", kind: "missing" as const }],
    },
    {
      id: "accept",
      verb: "counterparty signs",
      title:
        run.acceptance?.state === "accepted"
          ? "The counterparty signs the terms"
          : run.acceptance?.state === "declined"
            ? "The counterparty declined the terms"
            : "The counterparty signs the terms",
      actor: "Counterparty",
      actorRole: "payee",
      status: run.acceptance?.state === "accepted" ? "done" : "pending",
      narration: !run.acceptance
        ? "This record predates the countersignature. It is the settlement as it happened, and this page does not add a signature it cannot show."
        : run.acceptance.state === "accepted"
          ? `The payee signed the terms hash the payer registered, in their own transaction. Without it the registry refused every payee action, so this signature is what started the work rather than a formality.`
          : run.acceptance.state === "declined"
            ? "The counterparty declined. Their refusal is recorded and nothing started: the escrow stays locked and no stage opened."
            : run.acceptance.state === "unavailable"
              ? `This registry was deployed before countersigning, so it did not require a signature. ${run.acceptance.reason ?? ""}`
              : "The terms are registered and the escrow is locked. The counterparty has not signed yet, so nothing has started and every later phase below is still pending.",
      facts: run.acceptance
        ? [
            { label: "Signer", value: run.acceptance.signer, kind: "address", href: addressHref(run, run.acceptance.signer) },
            {
              label: "Terms hash",
              value: run.acceptance.termsHash,
              kind: "hash",
              note: "the policy hash the payer registered",
            },
            ...(run.acceptance.txHash
              ? [
                  {
                    label: "Signature tx",
                    value: run.acceptance.txHash,
                    kind: "tx" as const,
                    href: txHref(run, run.acceptance.txHash),
                  },
                ]
              : []),
            ...(run.acceptance.at
              ? [{ label: "Signed at", value: run.acceptance.at, kind: "text" as const }]
              : [{ label: "State", value: run.acceptance.state, kind: "text" as const }]),
          ]
        : [{ label: "Countersignature", value: "not part of this record", kind: "missing" as const }],
    },
    {
      id: "open",
      verb: "open",
      title: "The payee opens the stage",
      actor: "Payee",
      actorRole: "payee",
      status: signed ? "done" : "pending",
      narration: signed
        ? "Only the payee can open their own stage, and only after their signature on the terms. That makes starting the work a signed act by the person doing it, rather than a checkbox the payer sets for them."
        : "Not started: the counterparty has not signed the terms yet, so the stage is still LOCKED and the registry would refuse this call.",
      facts: [txFact(run, "Open tx", signed ? run.txs.open : undefined)],
    },
    {
      id: "evidence",
      verb: "submit proof",
      title: "The evidence is committed, its ciphertext would go to Walrus",
      actor: "Payee",
      actorRole: "payee",
      status: !signed ? "pending" : storePending ? "partial" : "done",
      narration: storePending
        ? `The payee submits a fingerprint of the evidence, so anyone can check that the text the juror read is the text that was committed. The storage leg stayed pending: ${storePending.reason}.`
        : "The payee submits a fingerprint of the evidence to the registry, and the sealed ciphertext is written to Walrus under the agreement's retention window.",
      facts: [
        txFact(run, "Submit tx", run.txs.submit),
        ...(storePending
          ? [{ label: "Walrus", value: "pending", kind: "missing" as const, note: storePending.reason }]
          : []),
      ],
    },
    {
      id: "juror",
      verb: "juror rules",
      title: "The juror grades the proof",
      actor: "Juror",
      actorRole: "juror",
      status: !signed ? "pending" : verdict ? "done" : "partial",
      narration: verdict
        ? verdict.rationale
        : `The juror read the evidence against the clause and returned a grade of ${percent(
            run.releaseBps,
          )}, not a pass or a fail. The reasoning is committed as a hash; the grade itself is what the verifier signed.`,
      facts: [
        { label: "Release", value: `${money(run.releasedUsdc)} to the payee`, kind: "amount", note: percent(run.releaseBps) },
        {
          label: "Return",
          value: `${money(run.refundedUsdc)} to the payer`,
          kind: "amount",
          note: percent(10_000 - run.releaseBps),
        },
        { label: "Verdict hash", value: run.verdictHash, kind: "hash", note: "commits the reasoning that produced the grade" },
        ...(verdict?.model ? [{ label: "Model", value: verdict.model, kind: "text" as const }] : []),
      ],
    },
    {
      id: "signature",
      verb: "verifier signs",
      title: "The verifier signs the grade",
      actor: "Verifier",
      actorRole: "verifier",
      status: signed && verdict ? "done" : "pending",
      narration: `One signature covers the evidence hash, the ${percent(
        run.releaseBps,
      )} release and a hash of the juror's reasoning, under the registry's EIP-712 domain. The chain will act on that signature and on nothing else. The verifier is a named, trusted oracle, and this flow says so.`,
      facts: [
        { label: "releaseBps", value: String(run.releaseBps), kind: "text", note: "inside the signature" },
        { label: "Verdict hash", value: run.verdictHash, kind: "hash" },
      ],
    },
    {
      id: "settle",
      verb: "settle",
      title: run.settled ? "Arc pays out in one transaction" : "Arc refuses the proof",
      actor: "Arc",
      actorRole: "arc",
      status: signed && run.settled ? "done" : "pending",
      narration: run.settled
        ? `${money(run.releasedUsdc)} is released to the payee and ${money(
            run.refundedUsdc,
          )} returns to the payer. Both legs leave escrow in the same call, so the split is exact and cannot be half applied.`
        : "The juror refused the proof, so nothing is paid. The stage reopens for a new submission and the escrow stays locked until one is verified.",
      facts: [
        txFact(run, "Settle tx", run.txs.settle, run.blockNumber ? `block ${run.blockNumber.toLocaleString("en-US")}` : undefined),
        { label: "Released", value: `${money(run.releasedUsdc)} to the payee`, kind: "amount", note: percent(run.releaseBps) },
        { label: "Refunded", value: `${money(run.refundedUsdc)} to the payer`, kind: "amount", note: percent(10_000 - run.releaseBps) },
      ],
    },
  ];
}

/** The split bar needs whole percentages that add to 100. */
export function splitPercent(releaseBps: number): { released: number; refunded: number } {
  const released = Math.max(0, Math.min(100, releaseBps / 100));
  return { released, refunded: 100 - released };
}
