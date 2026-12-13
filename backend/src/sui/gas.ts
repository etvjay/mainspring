/**
 * Gas for the one Sui transaction this service sends: the per-agreement Seal policy object.
 *
 * The budget used to be 80,000,000 MIST (0.08 SUI), which is 22x what a draft costs, and the node
 * refuses to even select gas coins when the writer's balance is under the budget — so a writer holding
 * 0.0608 SUI could not draft at all while the actual cost of a draft is 0.0036 SUI. Measured, not
 * guessed: 50 consecutive successful `policy::new_policy` transactions from the writer
 * (0x325fe8a1…4c6c) each consumed 3,576,400 MIST (1,000,000 computation at a 1000 MIST gas price,
 * 2,576,400 storage, no rebate), and a simulation of the same PTB on 2026-12-11 agreed.
 *
 * The budget is therefore set to ~5.6x the measured cost: enough headroom that a real draft cannot
 * fail on gas even if the reference gas price rises ~19x (storage cost is price-independent), and low
 * enough that a thinly funded demo writer can still draft instead of failing gas selection.
 */
export const SUI_COIN_TYPE = "0x2::sui::SUI";
export const WAL_COIN_TYPE = "0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL";
/**
 * WAL is a different coin type on each network, and a balance read with the wrong one answers 0 — which
 * reads exactly like "unfunded". The storage writer holds canoncial mainnet WAL, so it reads this one.
 */
export const WAL_COIN_TYPES = {
  testnet: WAL_COIN_TYPE,
  mainnet: "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL",
} as const;

/** What one draft cost on chain, 50/50 transactions, 2026-12-09..11. Kept as the floor a budget must beat. */
export const MEASURED_DRAFT_GAS_MIST = 3_576_400n;

/** 0.02 SUI: 5.6x the measured cost. Overridable, but never below 2x what a draft has been observed to cost. */
export const MIN_DRAFT_GAS_BUDGET_MIST = 2n * MEASURED_DRAFT_GAS_MIST;
export const DEFAULT_DRAFT_GAS_BUDGET_MIST = 20_000_000n;

export function draftGasBudget(configured = process.env.DRAFT_GAS_BUDGET_MIST): bigint {
  const trimmed = configured?.trim() ?? "";
  if (!trimmed || ![...trimmed].every(isDigit)) return DEFAULT_DRAFT_GAS_BUDGET_MIST;
  const parsed = BigInt(trimmed);
  return parsed > MIN_DRAFT_GAS_BUDGET_MIST ? parsed : DEFAULT_DRAFT_GAS_BUDGET_MIST;
}

/** A writer under this cannot pay for many drafts (0.1 SUI ≈ 28 drafts at the measured cost). */
export const LOW_SUI_WARNING_MIST = 100_000_000n;
/** One 53-epoch evidence blob costs ~194M WAL units, one receipt ~18.3M; under this, evidence uploads stop. */
export const LOW_WAL_WARNING_UNITS = 200_000_000n;

export const SUI_FAUCET_URL = "https://faucet.sui.io/?network=testnet";

/** MIST to a decimal SUI string, without depending on the SDK's formatter. */
export function formatSui(mist: bigint): string {
  const whole = mist / 1_000_000_000n;
  const fraction = (mist % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** WAL units are base units (9 decimals like SUI). */
export function formatWal(units: bigint): string {
  return formatSui(units);
}

/**
 * The one failure this service has to make legible: the writer cannot pay for a draft.
 *
 * `status` is what the HTTP layer answers with, and `body` is merged into the JSON error so a client
 * can act on the numbers instead of parsing a sentence.
 */
export class InsufficientSuiGasError extends Error {
  readonly status = 503;
  readonly code = "SUI_GAS_SHORTFALL";
  readonly body: {
    code: string;
    address: string;
    balanceMist: string;
    balanceSui: string;
    requiredMist: string;
    requiredSui: string;
    shortfallMist: string;
    shortfallSui: string;
    fix: string;
  };

  constructor(args: { address: string; balanceMist: bigint; budgetMist: bigint; cause?: string }) {
    const shortfall = args.budgetMist > args.balanceMist ? args.budgetMist - args.balanceMist : 0n;
    const cause = args.cause ? ` (${args.cause})` : "";
    super(
      `the Sui writer ${args.address} holds ${formatSui(args.balanceMist)} SUI but a draft needs a gas budget of ${formatSui(args.budgetMist)} SUI (short by ${formatSui(shortfall)} SUI); fund it at ${SUI_FAUCET_URL}${cause}`,
    );
    this.name = "InsufficientSuiGasError";
    this.body = {
      code: this.code,
      address: args.address,
      balanceMist: args.balanceMist.toString(),
      balanceSui: formatSui(args.balanceMist),
      requiredMist: args.budgetMist.toString(),
      requiredSui: formatSui(args.budgetMist),
      shortfallMist: shortfall.toString(),
      shortfallSui: formatSui(shortfall),
      fix: `send SUI to ${args.address} on Sui testnet (${SUI_FAUCET_URL}); the faucet needs a person for its captcha`,
    };
  }
}

/** Before signing: gas selection fails on the balance, not on the cost, so check what it will check. */
export function assertSufficientGas(args: { address: string; balanceMist: bigint; budgetMist: bigint }): void {
  if (args.balanceMist < args.budgetMist) {
    throw new InsufficientSuiGasError(args);
  }
}

/**
 * The SDK reports a shortfall as a plain Error while building the transaction; nothing about the message
 * says which wallet or how much is missing. Returns the typed error for that case and `null` for anything
 * else, so a different Sui failure is not silently relabelled as a funding problem.
 */
export function gasShortfallFromSdkError(
  error: unknown,
  args: { address: string; balanceMist: bigint; budgetMist: bigint },
): InsufficientSuiGasError | null {
  const message = error instanceof Error ? error.message : String(error);
  // Substring checks, not regexes: the message is SDK output and a regex over it is a parsing surface
  // nothing here needs.
  const lower = message.toLowerCase();
  const isGasSelection =
    lower.includes("unable to perform gas selection") ||
    lower.includes("insufficient sui balance") ||
    lower.includes("required budget");
  if (!isGasSelection) return null;
  const budgetMist = requiredBudgetFrom(message) ?? args.budgetMist;
  return new InsufficientSuiGasError({ ...args, budgetMist, cause: firstLine(message) });
}

/** The budget the node complained about, read as the digits after "required budget". */
function requiredBudgetFrom(message: string): bigint | null {
  for (const marker of ["required budget", "required amount"]) {
    const at = message.toLowerCase().indexOf(marker);
    if (at === -1) continue;
    let start = at + marker.length;
    while (start < message.length && !isDigit(message[start])) start++;
    let end = start;
    while (end < message.length && isDigit(message[end])) end++;
    if (end > start) return BigInt(message.slice(start, end));
  }
  return null;
}

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= "0" && char <= "9";
}

function firstLine(message: string): string {
  return (message.split("\n").find((line) => line.trim().length > 0) ?? message).trim().slice(0, 200);
}

export interface BalanceWarning {
  code: "SUI_LOW" | "WAL_LOW" | "BALANCES_UNAVAILABLE";
  message: string;
}

/** Low-balance warnings, so an operator sees a dry wallet in `/health` before a judge does. */
export function balanceWarnings(args: {
  address: string;
  sui?: bigint;
  wal?: bigint;
  error?: string;
  suiWarnBelow?: bigint;
  walWarnBelow?: bigint;
  /** What the SUI is for, so a warning about the storage writer does not talk about drafting. */
  suiPurpose?: string;
}): BalanceWarning[] {
  if (args.error) {
    return [
      {
        code: "BALANCES_UNAVAILABLE",
        message: `cannot read the Sui balances of ${args.address}: ${args.error}; funding state unknown`,
      },
    ];
  }
  const warnings: BalanceWarning[] = [];
  if (args.sui !== undefined && args.sui < (args.suiWarnBelow ?? LOW_SUI_WARNING_MIST)) {
    warnings.push({
      code: "SUI_LOW",
      message: `writer ${args.address} holds ${formatSui(args.sui)} SUI, under the ${formatSui(
        args.suiWarnBelow ?? LOW_SUI_WARNING_MIST,
      )} SUI floor: ${args.suiPurpose ?? `a draft needs ${formatSui(DEFAULT_DRAFT_GAS_BUDGET_MIST)} SUI of headroom and evidence writes pay gas too`}`,
    });
  }
  if (args.wal !== undefined && args.wal < (args.walWarnBelow ?? LOW_WAL_WARNING_UNITS)) {
    warnings.push({
      code: "WAL_LOW",
      message: `writer ${args.address} holds ${formatWal(args.wal)} WAL, under the ${formatWal(
        args.walWarnBelow ?? LOW_WAL_WARNING_UNITS,
      )} WAL floor: one 53-epoch evidence blob costs ~194M units`,
    });
  }
  return warnings;
}
