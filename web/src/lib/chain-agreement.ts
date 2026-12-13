/**
 * One agreement, read from the registry itself.
 *
 * The agreement page used to resolve only from the service's in-memory run ledger, so a share link
 * was good for as long as that process lived: after a restart the page had a heading and nothing to
 * put under it. Everything a payee needs in order to countersign — the parties, the terms hash, the
 * acceptance time, the escrow per stage and the deadline — is stored on Arc, so this reads it there
 * and leaves the ledger as the source of phase detail only.
 *
 * The selectors are pinned rather than computed: the page has no keccak implementation. A test
 * checks each one against the contract's generated ABI, so a rename in `ReactiveEventRegistry` cannot
 * silently make this read return nothing.
 *
 * Every optional getter is allowed to fail on its own. A registry deployed before `acceptedAt`
 * existed reverts that call, and the page must say "unknown, because this registry did not answer"
 * rather than treat a revert as "not signed".
 */
import { formatUsdcUnits } from "./registration";

/** keccak256("<signature>")[0..4] for the getters this page reads. */
export const CHAIN_SELECTORS = {
  /** agreements(bytes32) */
  agreements: "0x9e1f68c7",
  /** acceptedAt(bytes32) */
  acceptedAt: "0xa706959a",
  /** stages(bytes32,uint32) */
  stages: "0x78e6c555",
  /** settledStages(bytes32) */
  settledStages: "0x3413275d",
  /** completedAt(bytes32) */
  completedAt: "0xbc410f0e",
  /** documentPack(bytes32) */
  documentPack: "0x0e358ebb",
} as const;

/** The registry's stage states, in the numeric order the contract assigns them. */
export const STAGE_STATE_NAMES = ["none", "locked", "open", "submitted", "settled", "rejected"] as const;
export type StageState = (typeof STAGE_STATE_NAMES)[number] | "unknown";

export interface ChainStage {
  id: number;
  state: StageState;
  /** Why the state is unknown, when it is: the read failed, or the code is not one this build knows. */
  unknownReason: string | null;
  amountUnits: bigint;
  /** 32-byte evidence commitment, zero until the payee submits. */
  evidenceHash: string;
  /** Unix seconds after which the evidence commitment expires; 0 when nothing was submitted. */
  evidenceExpiresAt: number;
  submittedAt: number;
}

export interface ChainAgreement {
  agreementId: string;
  registry: string;
  chainId: number;
  explorer: string;
  payer: string;
  payee: string;
  verifier: string;
  policyHash: string;
  policyVersion: number;
  stageCount: number;
  termEpochs: number;
  /** Unix seconds. */
  agreementEnd: number;
  createdAt: number;
  active: boolean;
  /** Unix seconds at which the payee countersigned. 0 means not signed yet, null means unreadable. */
  acceptedAt: number | null;
  acceptedAtUnknownReason: string | null;
  /** The committed document pack hash, null when zero, unreadable, or absent on this registry. */
  documentPack: string | null;
  documentPackUnknownReason: string | null;
  settledStages: number | null;
  completedAt: number | null;
  stages: ChainStage[];
  /** When this page read it, so a screenshot can be dated. */
  readAt: string;
}

export type ChainRead = { ok: true; agreement: ChainAgreement } | { ok: false; reason: string };

export interface ChainReadArgs {
  agreementId: string;
  registry: string;
  rpc: string;
  chainId: number;
  explorer: string;
}

const ZERO = `0x${"0".repeat(64)}`;
const DEADLINE_MS = 12_000;

type CallResult = { ok: true; data: string } | { ok: false; reason: string };

/** One `eth_call`. A revert is a failed read the caller names, never an empty answer. */
async function ethCall(rpc: string, to: string, data: string): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
  try {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, reason: `the RPC returned ${response.status}` };
    const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) return { ok: false, reason: body.error.message ?? "the call reverted" };
    if (typeof body.result !== "string" || !/^0x[0-9a-fA-F]*$/.test(body.result)) {
      return { ok: false, reason: "the RPC returned no result" };
    }
    return { ok: true, data: body.result };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

const word = (data: string, index: number): string => data.slice(2 + index * 64, 2 + (index + 1) * 64).toLowerCase();

const addressOf = (data: string, index: number): string => `0x${word(data, index).slice(24)}`;

const uintOf = (data: string, index: number): number => Number(BigInt(`0x${word(data, index) || "0"}`));

const hexWord = (value: string): string => value.toLowerCase().replace(/^0x/, "").padStart(64, "0");

const idArgument = (agreementId: string): string => hexWord(agreementId);

const stageState = (code: number): { state: StageState; unknownReason: string | null } =>
  code >= 0 && code < STAGE_STATE_NAMES.length
    ? { state: STAGE_STATE_NAMES[code] as StageState, unknownReason: null }
    : { state: "unknown", unknownReason: `this registry reported stage state ${code}, which this build does not know` };

/**
 * Read one agreement and its stages. A reverting optional getter leaves that field unknown with its
 * reason; only "the registry does not have this agreement" fails the whole read.
 */
export async function readChainAgreement(args: ChainReadArgs): Promise<ChainRead> {
  const id = args.agreementId.toLowerCase();
  const base = await ethCall(args.rpc, args.registry, `${CHAIN_SELECTORS.agreements}${idArgument(id)}`);
  if (!base.ok) return { ok: false, reason: `the registry did not answer agreements(${id}): ${base.reason}` };
  if (base.data.length < 2 + 11 * 64) {
    return { ok: false, reason: `the registry returned ${(base.data.length - 2) / 2} bytes for the agreement, fewer than the 11 fields it stores` };
  }

  const payer = addressOf(base.data, 0);
  if (payer === `0x${"0".repeat(40)}`) {
    return { ok: false, reason: `the registry at ${args.registry} has no agreement with this id; its payer slot is empty` };
  }

  const stageCount = uintOf(base.data, 5);
  const agreement: ChainAgreement = {
    agreementId: id,
    registry: args.registry,
    chainId: args.chainId,
    explorer: args.explorer,
    payer,
    payee: addressOf(base.data, 1),
    verifier: addressOf(base.data, 2),
    policyHash: `0x${word(base.data, 3)}`,
    policyVersion: uintOf(base.data, 4),
    stageCount,
    termEpochs: uintOf(base.data, 6),
    agreementEnd: uintOf(base.data, 7),
    createdAt: uintOf(base.data, 8),
    active: uintOf(base.data, 10) !== 0,
    acceptedAt: null,
    acceptedAtUnknownReason: null,
    documentPack: null,
    documentPackUnknownReason: null,
    settledStages: null,
    completedAt: null,
    stages: [],
    readAt: new Date().toISOString(),
  };

  const accepted = await ethCall(args.rpc, args.registry, `${CHAIN_SELECTORS.acceptedAt}${idArgument(id)}`);
  if (accepted.ok && accepted.data.length >= 66) {
    agreement.acceptedAt = uintOf(accepted.data, 0);
  } else {
    agreement.acceptedAtUnknownReason = accepted.ok ? "the registry returned no value" : accepted.reason;
  }

  const pack = await ethCall(args.rpc, args.registry, `${CHAIN_SELECTORS.documentPack}${idArgument(id)}`);
  if (pack.ok && pack.data.length >= 66) {
    const value = `0x${word(pack.data, 0)}`;
    agreement.documentPack = value === ZERO ? null : value;
  } else {
    agreement.documentPackUnknownReason = pack.ok
      ? "the registry returned no value"
      : `this registry did not answer documentPack: ${pack.reason}`;
  }

  const settled = await ethCall(args.rpc, args.registry, `${CHAIN_SELECTORS.settledStages}${idArgument(id)}`);
  if (settled.ok && settled.data.length >= 66) agreement.settledStages = uintOf(settled.data, 0);

  const completed = await ethCall(args.rpc, args.registry, `${CHAIN_SELECTORS.completedAt}${idArgument(id)}`);
  if (completed.ok && completed.data.length >= 66) agreement.completedAt = uintOf(completed.data, 0);

  const stages = await Promise.all(
    Array.from({ length: stageCount }, async (_, index) => {
      const read = await ethCall(
        args.rpc,
        args.registry,
        `${CHAIN_SELECTORS.stages}${idArgument(id)}${hexWord(index.toString(16))}`,
      );
      if (!read.ok || read.data.length < 2 + 5 * 64) {
        const reason = read.ok ? "the registry returned no stage" : read.reason;
        return {
          id: index,
          state: "unknown" as StageState,
          unknownReason: `stage ${index} could not be read: ${reason}`,
          amountUnits: 0n,
          evidenceHash: ZERO,
          evidenceExpiresAt: 0,
          submittedAt: 0,
        };
      }
      const decoded = stageState(uintOf(read.data, 0));
      return {
        id: index,
        state: decoded.state,
        unknownReason: decoded.unknownReason,
        amountUnits: BigInt(`0x${word(read.data, 1)}`),
        evidenceHash: `0x${word(read.data, 2)}`,
        evidenceExpiresAt: uintOf(read.data, 3),
        submittedAt: uintOf(read.data, 4),
      };
    }),
  );
  agreement.stages = stages;

  return { ok: true, agreement };
}

/** The escrow the registry holds for this agreement, across its stages. */
export function chainEscrowUnits(agreement: ChainAgreement): bigint {
  return agreement.stages.reduce((total, stage) => total + stage.amountUnits, 0n);
}

/** `0.02 USDC`, from six-decimal base units. */
export function chainUsdc(units: bigint): string {
  return `${formatUsdcUnits(units)} USDC`;
}

/** Unix seconds as an ISO instant, or the reason it cannot be shown. */
export function chainIso(seconds: number | null): string | null {
  if (seconds === null || seconds === 0) return null;
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

/** True when the payee has countersigned the terms. Null when the registry did not answer. */
export function acceptanceOnChain(agreement: ChainAgreement): boolean | null {
  if (agreement.acceptedAt === null) return null;
  return agreement.acceptedAt > 0;
}
