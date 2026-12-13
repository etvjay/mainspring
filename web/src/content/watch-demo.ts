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

import { REGISTRY_FALLBACK } from "./settled";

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
  /** What happened to the stored bytes: true only when they came out of `seal.encrypt`. */
  sealed: boolean;
  /** What the artifact asked for. Sealed can be false while this is true, and then the reason says why. */
  sealRequired?: boolean;
  sealReason?: string | null;
  reason: string | null;
}

export interface WatchPack {
  version: number;
  /** The committed pack hash. Null means the record did not carry it; the reason says why. */
  packHash: string | null;
  /** Why the pack hash is unknown, when it is. */
  reason?: string | null;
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

/**
 * READ FROM CHAIN: GET /api/demo/agreements/0x949b0c0b… on 2026-12-13, the first agreement that carries
 * a real payee countersignature. Every hash below is the one that run returned; the settle, the
 * countersignature and the pack commitment are three separate transactions on the current registry.
 *
 * It is the fallback the agreement view shows when the service's recent-run ledger no longer holds the
 * agreement. The document pack is honestly pending: the storage writes failed for a real reason (the
 * writer's SUI balance), and this record carries that reason rather than a blob id it never received.
 */
export const RECORDED_RUN: WatchRun = {
  source: "committed",
  agreementId: "0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e",
  runId: "demo_c50e42b197bd",
  chainId: 5042002,
  registry: REGISTRY_FALLBACK,
  explorer: "https://explorer.testnet.arc.io",
  escrowUsdc: "0.02",
  releasedUsdc: "0.02",
  refundedUsdc: "0",
  releaseBps: 10000,
  verdictHash: "0x017513e60d2486409fc995a25b830b1ffc158f25d34aee986932042d41b7c7d0",
  settled: true,
  blockNumber: 77089624,
  txs: {
    register: "0x3776ec11d296d914de9ad822141b358a475d8c176564c93220df0c2f8bc64f44",
    open: "0xd3c2c0ab86aeb36a83b35dd09d8436932ae827dd1550ef350e27caad5db508a7",
    submit: "0xa660cd5888d3cf23862629bc53218f70aeae48c037556f0ef87727ff8c6eec9c",
    settle: "0x83e1e1b9fcf2ff62147a8e473e6104113fe6883dc3c824b3b6bb6b0a246adf74",
  },
  verdict: {
    decision: "release_full",
    rationale: "The evidence establishes each performance requirement of the clause: no horizontal scroll at 390px, single-thumb completion verified across the screens, and LCP of 2.1s on throttled 4G, which is under the 2.5s threshold. The staging link is provided and screenshots are attached for the five screens, satisfying the deliverable requirement. No requirement of the clause is left unsatisfied by the evidence.",
    citations: [
      { ref: "evidence", excerpt: "Staging link https://staging.example/checkout" },
      { ref: "evidence", excerpt: "LCP 2.1s on throttled 4G" },
      { ref: "evidence", excerpt: "no horizontal scroll at 390px" },
      { ref: "evidence", excerpt: "single-thumb completion verified on five screens with screenshots attached" },
    ],
    model: "model:zai-org/GLM-5.3-Flash",
  },
  pending: [
    {
      step: "store",
      reason: "Walrus testnet writes are unavailable; the evidence was passed inline and its hash committed on Arc",
    },
  ],
  clause: "Bench Supply pays Lena Ortiz 0.02 USDC for a mobile checkout rebuild. The work is done when the checkout page does not scroll sideways at 390px, the form can be completed with one thumb, and the largest content paint stays under 2.5 seconds on a throttled 4G connection. Lena sends a staging link and one screenshot per screen. Due 2026-12-20.",
  payer: "0x9E478941762e6B7B3B1713EE391342bd144fF9b1",
  payee: "0xf821d2a6d58466A374E04985497c8d08aD7eF51d",
  termsHash: "0x423b35da6a319e50b7e8cbf05050732b7235c6d797d19af0b0a33e065515e4cc",
  acceptance: {
    state: "accepted",
    enforced: true,
    signer: "0xf821d2a6d58466A374E04985497c8d08aD7eF51d",
    termsHash: "0x423b35da6a319e50b7e8cbf05050732b7235c6d797d19af0b0a33e065515e4cc",
    at: "2026-12-13T09:02:54.813Z",
    txHash: "0xb9f187dd5c02c3e19913d11d8bfde360859d9acc09d72de09c9b83058db15a5c",
  },
  awaitingAcceptance: false,
  awaitingPayeeAction: false,
  pack: {
    version: 1,
    packHash: "0xbc855b2b043f7ec12faf5577aab22df032af7514ffdb0ed9e4b5e901be3f0d56",
    committed: true,
    commitTx: "0xc7d8212698cc212aba77402543ca4e5ab5b8a325aa09ce9c2709178bbedaf78a",
    commitReason: null,
    artifacts: [
      {
        name: "clause",
        hash: "0x67c2fd7ee449b440b2a0c496b4d84fc5a7217e2f5d1ce5c513871281cc5a0e7c",
        status: "pending",
        via: null,
        blobId: null,
        sealed: false,
        reason: "morse entry failed after 1 attempt(s): TransportError: Walrus call failed: Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account 0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c to satisfy required budget 4975309.",
      },
      {
        name: "policy",
        hash: "0x9aa05f186ce3f956e6d50b1d93fbeabb37c83d2671b45b28edca44d194f7611d",
        status: "pending",
        via: null,
        blobId: null,
        sealed: false,
        reason: "morse entry failed after 1 attempt(s): TransportError: Walrus call failed: Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account 0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c to satisfy required budget 4975309.",
      },
      {
        name: "evidence",
        hash: "0xa87f7e196f3bf260b776796383a148075fa5761465c0fa99dd740a8bfca279fe",
        status: "pending",
        via: null,
        blobId: null,
        sealed: true,
        reason: "morse entry failed after 1 attempt(s): TransportError: Walrus call failed: Unable to perform gas selection due to insufficient SUI balance (in address balance or coins) for account 0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c to satisfy required budget 4975309.",
      },
    ],
  },
  timeline: [
    { at: "2026-12-13T09:02:38.825Z", actor: "payer", action: "register", detail: "Registered the clause and escrowed 0.02 USDC.", txHash: "0x3776ec11d296d914de9ad822141b358a475d8c176564c93220df0c2f8bc64f44" },
    { at: "2026-12-13T09:02:48.352Z", actor: "payer", action: "pack", detail: "Committed the document pack 0xbc855b2b043f7ec12faf5577aab22df032af7514ffdb0ed9e4b5e901be3f0d56 on Arc.", txHash: "0xc7d8212698cc212aba77402543ca4e5ab5b8a325aa09ce9c2709178bbedaf78a" },
    { at: "2026-12-13T09:02:54.813Z", actor: "payee", action: "accept", detail: "Countersigned terms hash 0x423b35da6a319e50b7e8cbf05050732b7235c6d797d19af0b0a33e065515e4cc.", txHash: "0xb9f187dd5c02c3e19913d11d8bfde360859d9acc09d72de09c9b83058db15a5c" },
    { at: "2026-12-13T09:03:01.246Z", actor: "payee", action: "open", detail: "Opened the stage; the work starts here.", txHash: "0xd3c2c0ab86aeb36a83b35dd09d8436932ae827dd1550ef350e27caad5db508a7" },
    { at: "2026-12-13T09:03:07.708Z", actor: "payee", action: "submit", detail: "Committed evidence hash 0xa87f7e196f3bf260b776796383a148075fa5761465c0fa99dd740a8bfca279fe.", txHash: "0xa660cd5888d3cf23862629bc53218f70aeae48c037556f0ef87727ff8c6eec9c" },
    { at: "2026-12-13T09:03:48.878Z", actor: "arc", action: "settle", detail: "Released 0.02 USDC to the payee and returned 0 USDC to the payer.", txHash: "0x83e1e1b9fcf2ff62147a8e473e6104113fe6883dc3c824b3b6bb6b0a246adf74" },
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
  const evidenceArtifact = run.pack?.artifacts.find((artifact) => artifact.name === "evidence");
  const evidenceStored = evidenceArtifact?.status === "stored";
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
              value: pack.packHash ?? "unknown",
              kind: pack.packHash ? "hash" : "missing",
              note: pack.packHash
                ? pack.committed
                  ? "committed on Arc"
                  : "not committed"
                : (pack.reason ?? "the record did not carry it"),
            },
            ...(pack.commitTx
              ? [{ label: "Pack tx", value: pack.commitTx, kind: "tx" as const, href: txHref(run, pack.commitTx) }]
              : []),
            // `sealed` is what happened to the bytes, not what the artifact asked for: a plaintext blob
            // is never labelled as a ciphertext, and the reason travels when sealing was required.
            ...pack.artifacts.map((artifact) => ({
              label: `${artifact.name}${artifact.sealed ? " (sealed)" : ""}`,
              value:
                artifact.status === "stored"
                  ? (artifact.blobId ?? "stored")
                  : `pending: ${artifact.reason ?? "no reason reported"}`,
              kind: artifact.status === "stored" ? ("hash" as const) : ("missing" as const),
              note: artifact.sealRequired && !artifact.sealed
                ? `plaintext${artifact.sealReason ? `: ${artifact.sealReason}` : ""}`
                : artifact.via
                  ? `via ${artifact.via}`
                  : undefined,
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
      title: "The evidence is committed, and the stored copy says what it is",
      actor: "Payee",
      actorRole: "payee",
      status: !signed ? "pending" : storePending ? "partial" : "done",
      narration: storePending
        ? `The payee submits a fingerprint of the evidence, so anyone can check that the text the juror read is the text that was committed. The storage leg stayed pending: ${storePending.reason}.`
        : evidenceStored && evidenceArtifact?.sealed
          ? "The payee submits a fingerprint of the evidence to the registry, and the sealed ciphertext is written to Walrus under the agreement's retention window."
          : `The payee submits a fingerprint of the evidence to the registry, and the evidence is written to Walrus. The artifact reports these bytes are not a ciphertext: ${evidenceArtifact?.sealReason ?? "no seal result was reported"}.`,
      facts: [
        txFact(run, "Submit tx", run.txs.submit),
        ...(storePending
          ? [{ label: "Walrus", value: "pending", kind: "missing" as const, note: storePending.reason }]
          : evidenceStored
            ? [
                {
                  label: "Stored bytes",
                  value: evidenceArtifact?.sealed ? "sealed ciphertext" : "plaintext",
                  kind: "text" as const,
                  note: evidenceArtifact?.sealed
                    ? "the writer reported a seal result"
                    : (evidenceArtifact?.sealReason ?? "no seal result was reported"),
                },
              ]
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
