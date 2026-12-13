/**
 * The real record behind the in-app demo and viewer.
 *
 * Every value here was read from the live deployment (GET /health, GET /api/agreements/:id,
 * GET /api/agreements/:id/events, GET /api/receipts/:eventId) and from Arc testnet itself: the
 * released/refunded amounts, `releaseBps`, `verdictHash` and settlement block are decoded from the
 * `StageReleased` log inside each settlement transaction. They are committed history, not copy.
 *
 * `web/src/scripts/app-record.ts` re-reads the same fields at runtime and reports whether the live
 * chain still matches; when a fetch fails the page keeps these values and says so.
 */

import { NETWORKS, type NetworkName } from "./networks";
import { selectedNetwork } from "../lib/network-store";

/**
 * An empty or whitespace-only override is the same as none: never fetch from the page's own origin.
 * The testnet service has been live since the first deploy; the mainnet service is set only when one
 * exists, and the site never falls back to testnet when the visitor picked mainnet.
 */
const TESTNET_API_ENV = (import.meta.env.PUBLIC_API_BASE as string | undefined)?.trim();
const MAINNET_API_ENV = (import.meta.env.PUBLIC_API_BASE_MAINNET as string | undefined)?.trim();

export const API_BASE = (TESTNET_API_ENV || "https://mainspring.64-177-224-185.sslip.io").replace(/\/+$/, "");

/** The API for one network, or null when no service exists for it yet. */
export function apiBaseFor(network: NetworkName): string | null {
  if (network === "testnet") return API_BASE;
  return MAINNET_API_ENV ? MAINNET_API_ENV.replace(/\/+$/, "") : null;
}

/**
 * The registry this build falls back to when the service cannot answer. It is the testnet deployment the
 * countersigned settlement below ran on; every surface that shows an address reads the live value from
 * `/health` at runtime and only shows this when that read fails. Mainnet has no compiled fallback: an
 * address there is the owner's deployment and is only ever read from the service.
 */
export const REGISTRY_FALLBACK: string = NETWORKS.testnet.registry.address;
export const REGISTRY_FALLBACK_MAINNET = NETWORKS.mainnet.registry.address;

/** The testnet view, kept for the committed record and for callers that never leave testnet. */
export const ARC = {
  chainId: NETWORKS.testnet.arc.chainId,
  chainName: "Arc testnet",
  rpc: NETWORKS.testnet.arc.rpc,
  explorer: NETWORKS.testnet.arc.explorer,
  registry: REGISTRY_FALLBACK,
  domain: { name: "ReactiveEventProtocol", version: "1" },
} as const;

/** The same view for the network the visitor picked. */
export function arcFor(network: NetworkName) {
  const def = NETWORKS[network].arc;
  return {
    chainId: def.chainId,
    chainName: def.name,
    rpc: def.rpc,
    explorer: def.explorer,
    registry: NETWORKS[network].registry.address,
    domain: { name: "ReactiveEventProtocol", version: "1" },
  } as const;
}

export const explorerTx = (hash: string, network: NetworkName = selectedNetwork()): string =>
  `${arcFor(network).explorer}/tx/${hash}`;
export const explorerAddress = (address: string, network: NetworkName = selectedNetwork()): string =>
  `${arcFor(network).explorer}/address/${address}`;

export type FieldKind = "tx" | "address" | "hash" | "amount" | "text" | "block";

export interface Field {
  label: string;
  value: string;
  kind: FieldKind;
  note?: string;
}

export interface SettledAgreement {
  /** short label for the switcher */
  label: string;
  /** the deal in one line */
  summary: string;
  id: string;
  payer: string;
  payee: string;
  verifier: string;
  /** USDC base units, 6 decimals */
  amountUnits: number;
  policyHash: string;
  policyVersion: number;
  registerTx: string;
  registerBlock: number;
  openTx: string;
  submitTx: string;
  settleTx: string;
  settleBlock: number;
  evidenceHash: string;
  releasedUnits: number;
  refundedUnits: number;
  releaseBps: number;
  verdictHash: string;
  receiptEventId: string;
  actionSequence: number;
  agreementEnd: number;
  evidenceExpiresAt: number;
  settledAt: number;
  sealPackageId: string;
  stageCount: number;
}

const SEAL_PACKAGE = "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0";

export const AGREEMENTS: SettledAgreement[] = [
  {
    label: "30 / 70",
    summary: "A graded delivery: three tenths released to the payee, the rest returned to the payer.",
    id: "0x098f4f7220a7afee62e061139d8f5c1dac2ab7490ac9c4bad8be63a29c8f843d",
    payer: "0x9E478941762e6B7B3B1713EE391342bd144fF9b1",
    payee: "0xf821d2a6d58466A374E04985497c8d08aD7eF51d",
    verifier: "0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD",
    amountUnits: 20_000,
    policyHash: "0x3b8bb8bd5036473d9f3fe327a2a41a2534ac50f5ed6040c6a539b2fa9c7c10af",
    policyVersion: 1,
    registerTx: "0x9bd71687459457f894c3820b0b40ec7605c800d0a31353e751e7d2e54170b8d2",
    registerBlock: 76916303,
    openTx: "0x98f5375983532d61e8d9aeffa98668cf89c72eec57a9b700850a93fc0044aa44",
    submitTx: "0x869de9a9a582062f3315a64807961ed4de318b366f53d4b7f2bbf50126888593",
    settleTx: "0xc224cfe73293f325ce9ebd8a9a6b05c89f7b884699021796fcb4b358e27ab6de",
    settleBlock: 76916335,
    evidenceHash: "0xffaaaec3b7d4073b0c1d4c992c5f92a372b878e03c48e57ca5d1ff239c1c76a7",
    releasedUnits: 6_000,
    refundedUnits: 14_000,
    releaseBps: 3_000,
    verdictHash: "0x9e62dcc609cc0cc2905b327afc232927cd11bbec326b6b91943eacf69c85af53",
    receiptEventId: "0xcd6f8e8420db7679b08728099839f845550e7ac5066f60016ab723ee30c6ec89",
    actionSequence: 2,
    agreementEnd: 1_797_152_323,
    evidenceExpiresAt: 1_799_747_923,
    settledAt: 1_797_065_946,
    sealPackageId: SEAL_PACKAGE,
    stageCount: 1,
  },
  {
    label: "80 / 20",
    summary: "A mostly-delivered stage: four fifths to the payee, the unmet fifth back to the payer.",
    id: "0xb12a2e7954bdc72a3b06a85626e70e131d50d5bcb8d61878c28782e74da73a04",
    payer: "0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399",
    payee: "0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5",
    verifier: "0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD",
    amountUnits: 20_000,
    policyHash: "0xa718ad0c5f643f2af16ba750f00941630a486fa6f88d298e76a434bcf0885702",
    policyVersion: 1,
    registerTx: "0x5d595242e486f7ff5c66d5483b38efb9ca7dee5a7a7ca8d9c941208cb860eae0",
    registerBlock: 76914756,
    openTx: "0x4497ad3ff655eb1fb5d2020990bc77a8a5bb9fededbd6238dda2b372e4320129",
    submitTx: "0xe91ba59096716f71039fe4a0a3115dbbc0ca61a0782aee0a0e853f6613ab9c82",
    settleTx: "0xeb70d0c79eaf69b83d6a90f21cc61c705526748db8f388895f124185a6ab3aa1",
    settleBlock: 76914949,
    evidenceHash: "0xb36409f286d2a235c63d36d2ab48519558fd9f3af7c6a3265a4b64045d404fa7",
    releasedUnits: 16_000,
    refundedUnits: 4_000,
    releaseBps: 8_000,
    verdictHash: "0x4742eed43e4fb401c19c3b35f4d8c21ae625087708ad02c1be238edd4d217cc9",
    receiptEventId: "0x1d36cf8009a813b5600b9951eed0339d490719b3e0fdd0236a57e27c6c490736",
    actionSequence: 2,
    agreementEnd: 1_797_151_549,
    evidenceExpiresAt: 1_799_747_149,
    settledAt: 1_797_065_253,
    sealPackageId: SEAL_PACKAGE,
    stageCount: 1,
  },
];

export const FLAGSHIP = AGREEMENTS[0] as SettledAgreement;

/** 6-decimal USDC base units to a display amount. */
export function usdc(units: number): string {
  const whole = Math.floor(units / 1_000_000);
  const cents = units % 1_000_000;
  return `${whole}.${String(cents).padStart(6, "0").replace(/0{1,3}$/, "")} USDC`;
}

export function bpsPercent(bps: number): string {
  return `${(bps / 100).toFixed(0)}%`;
}

/** The protocol's event history for one settled stage, in the order the subscriber observed it. */
export const EVENT_CHAIN = [
  "AGREEMENT_CREATED",
  "AGREEMENT_SIGNED",
  "AGREEMENT_FUNDED",
  "AGREEMENT_ADVANCED",
  "MILESTONE_SUBMITTED",
  "MILESTONE_VERIFIED",
  "PAYMENT_EXECUTED",
  "AGREEMENT_COMPLETED",
] as const;

export type StageId = "register" | "seal" | "store" | "submit" | "juror" | "sign" | "settle";

export interface DemoStep {
  /** matches the landing's hop order */
  id: StageId;
  verb: string;
  title: string;
  actor: string;
  role: string;
  from: { name: string; meta: string };
  to: { name: string; meta: string };
  /** what travels along the beam, printed on the packet */
  packet: string;
  what: string;
  who: string;
  /** optional per-step caveat rendered as a callout */
  caveat?: "outage";
  fields: (a: SettledAgreement) => Field[];
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: "register",
    verb: "register + escrow",
    title: "Register the clause, lock the escrow",
    actor: "Arc",
    role: "settlement",
    from: { name: "Clause", meta: "the deal, as written" },
    to: { name: "Arc", meta: "escrow + stage state" },
    packet: "terms + 0.02 USDC",
    what: "The payer's USDC moves into the registry's escrow, and the policy hash is frozen into the agreement: one signature, one stage, opened for work.",
    who: "The payer signs; the registry holds the money and becomes the only authority on what the stage may do next.",
    fields: (a) => [
      { label: "Register tx", value: a.registerTx, kind: "tx" },
      { label: "Escrow", value: usdc(a.amountUnits), kind: "amount", note: "1 stage" },
      { label: "Policy hash", value: a.policyHash, kind: "hash" },
      { label: "Party", value: a.payer, kind: "address", note: "payer" },
    ],
  },
  {
    id: "seal",
    verb: "seal evidence",
    title: "Seal the evidence under the agreement policy",
    actor: "Seal",
    role: "privacy",
    from: { name: "Payee", meta: "the deliverable" },
    to: { name: "Seal", meta: "threshold encryption" },
    packet: "plaintext → ciphertext",
    what: "The deliverable is encrypted client-side. The key shares sit with Seal's key servers and are released only to the identities the agreement policy names, so the operator holding the file still cannot open it.",
    who: "The payee's client encrypts; Seal's key servers gate every decryption.",
    fields: (a) => [
      { label: "Seal package", value: a.sealPackageId, kind: "hash" },
      { label: "Identity", value: "agreement policy commitment", kind: "text", note: "not a wallet" },
      {
        label: "What Arc will see",
        value: "a hash of the ciphertext manifest",
        kind: "text",
        note: "never the plaintext",
      },
    ],
  },
  {
    id: "store",
    verb: "store on Walrus",
    title: "Store the ciphertext, keep the commitment",
    actor: "Walrus",
    role: "evidence",
    from: { name: "Payee", meta: "ciphertext" },
    to: { name: "Walrus", meta: "content-addressed blob" },
    packet: "ciphertext blob",
    what: "The ciphertext lands on Walrus and only its manifest hash is carried to Arc. The blob is public and unreadable; the commitment is what the contract checks.",
    who: "The payee's client writes; Walrus keeps the bytes for the term the agreement bought.",
    caveat: "outage",
    fields: (a) => [
      { label: "Commitment", value: a.evidenceHash, kind: "hash", note: "manifest hash, committed on Arc" },
      {
        label: "Blob id",
        value: "not written back",
        kind: "text",
        note: "the service's Walrus receipt write-back is failing on this testnet deployment",
      },
      {
        label: "Evidence expiry",
        value: new Date(a.evidenceExpiresAt * 1000).toISOString().slice(0, 10),
        kind: "text",
        note: "enforced on chain at submission",
      },
    ],
  },
  {
    id: "submit",
    verb: "submit proof",
    title: "Commit the proof to Arc",
    actor: "Protocol",
    role: "orchestration",
    from: { name: "Payee", meta: "submitEvidence" },
    to: { name: "Arc", meta: "stage → SUBMITTED" },
    packet: "evidenceHash",
    what: "The payee's own transaction writes the evidence commitment into the stage. The subscriber sees the event and carries the stage forward; nothing polls and nothing is scheduled.",
    who: "The payee signs the submission; the protocol service only observes, it holds no key that can move money.",
    fields: (a) => [
      { label: "Submit tx", value: a.submitTx, kind: "tx" },
      { label: "Evidence hash", value: a.evidenceHash, kind: "hash" },
      { label: "Stage", value: "SUBMITTED", kind: "text", note: "waiting on a verdict" },
    ],
  },
  {
    id: "juror",
    verb: "juror rules",
    title: "The juror grades the evidence",
    actor: "Juror",
    role: "judgment",
    from: { name: "Evidence", meta: "decrypted for the juror" },
    to: { name: "Verdict", meta: "a grade, with reasons" },
    packet: "graded verdict",
    what: "The deliverable is judged against the clause, not against a binary. This stage came back as a grade, so part of the escrow releases and the remainder returns to the payer, rather than calling the work a pass or a failure.",
    who: "The AI juror reads the evidence and returns a graded verdict, with every finding cited.",
    fields: (a) => [
      { label: "Release", value: `${usdc(a.releasedUnits)} to the payee`, kind: "amount", note: bpsPercent(a.releaseBps) },
      { label: "Return", value: `${usdc(a.refundedUnits)} to the payer`, kind: "amount", note: bpsPercent(10_000 - a.releaseBps) },
      {
        label: "Verdict hash",
        value: a.verdictHash,
        kind: "hash",
        note: "commits the juror's reasoning; the reasoning itself is not published",
      },
    ],
  },
  {
    id: "sign",
    verb: "verifier signs",
    title: "The verifier signs the verdict",
    actor: "Verifier",
    role: "signature",
    from: { name: "Verdict", meta: "off chain" },
    to: { name: "Attestation", meta: "EIP-712, signed" },
    packet: "releaseBps + verdictHash",
    what: "The grade becomes a signature: an EIP-712 graded attestation over the event id, the evidence hash, the release fraction and the verdict hash. The chain will act on this signature and on nothing else.",
    who: "The verifier key signs. It is a named, trusted oracle: the one place this flow asks you to trust an address.",
    fields: (a) => [
      { label: "Verifier", value: a.verifier, kind: "address", note: "signs every settlement" },
      { label: "releaseBps", value: String(a.releaseBps), kind: "text", note: "inside the signature" },
      { label: "Action sequence", value: String(a.actionSequence), kind: "text", note: "one per settlement" },
      // The EIP-712 domain separator is per chain, so the chain id printed here is the one the
      // signature was made for, never the build's testnet default.
      {
        label: "Domain",
        value: `${ARC.domain.name} v${ARC.domain.version} · ${arcFor(selectedNetwork()).chainId}`,
        kind: "text",
      },
    ],
  },
  {
    id: "settle",
    verb: "settle + write back",
    title: "Arc settles, the receipt is written",
    actor: "Arc",
    role: "settlement",
    from: { name: "Attestation", meta: "verifier-signed" },
    to: { name: "Settled", meta: "receipt appended" },
    packet: "USDC split",
    what: "One transaction releases the graded share and returns the remainder. Both legs leave Escrow in the same call, so the split is exact and cannot be half-applied.",
    who: "The registry settles from the verifier's signature; the subscriber appends the receipt that proves it.",
    fields: (a) => [
      { label: "Settle tx", value: a.settleTx, kind: "tx", note: `block ${a.settleBlock.toLocaleString("en-US")}` },
      { label: "Released", value: `${usdc(a.releasedUnits)} → payee`, kind: "amount", note: bpsPercent(a.releaseBps) },
      { label: "Refunded", value: `${usdc(a.refundedUnits)} → payer`, kind: "amount", note: bpsPercent(10_000 - a.releaseBps) },
      { label: "Receipt event", value: a.receiptEventId, kind: "hash", note: "appended to the receipt chain" },
    ],
  },
];
