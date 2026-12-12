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
  verdictHash: string;
  settled?: boolean;
  steps?: ApiStep[];
  pending?: Array<{ step: string; reason: string }>;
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
    verdictHash: run.verdictHash,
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
  id: "register" | "deposit" | "open" | "evidence" | "juror" | "signature" | "settle";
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
      id: "open",
      verb: "open",
      title: "The payee opens the stage",
      actor: "Payee",
      actorRole: "payee",
      status: "done",
      narration:
        "Only the payee can open their own stage. That makes starting the work a signed act by the person doing it, rather than a checkbox the payer sets for them.",
      facts: [txFact(run, "Open tx", run.txs.open)],
    },
    {
      id: "evidence",
      verb: "submit proof",
      title: "The evidence is committed, its ciphertext would go to Walrus",
      actor: "Payee",
      actorRole: "payee",
      status: storePending ? "partial" : "done",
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
      status: verdict ? "done" : "partial",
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
      status: "done",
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
      status: "done",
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
