/**
 * Spend guards. The API signs with the payer's key, so an unauthenticated or over-permissive caller
 * could drain the demo wallet. These checks run before any transaction is built.
 */
import { formatUnits } from "viem";

/** Hard ceiling for a single agreement's escrow, in USDC (6-decimal base units). */
export const MAX_ESCROW_PER_AGREEMENT = 5_000_000n;
/** Hard ceiling for one withdrawal, in USDC. */
export const MAX_WITHDRAW_PER_CALL = 10_000_000n;

export class SpendLimitError extends Error {
  readonly status = 400;
}

export function assertEscrowAllowed(args: { total: bigint; payerBalance: bigint; cap?: bigint }): void {
  const cap = args.cap ?? MAX_ESCROW_PER_AGREEMENT;
  if (args.total <= 0n) throw new SpendLimitError("escrow amount must be greater than zero");
  if (args.total > cap) {
    throw new SpendLimitError(
      `escrow ${formatUnits(args.total, 6)} USDC exceeds the per-agreement cap of ${formatUnits(cap, 6)} USDC`,
    );
  }
  if (args.total > args.payerBalance) {
    throw new SpendLimitError(
      `escrow ${formatUnits(args.total, 6)} USDC exceeds the payer balance of ${formatUnits(args.payerBalance, 6)} USDC`,
    );
  }
}

export function assertWithdrawAllowed(args: { pending: bigint; cap?: bigint }): void {
  const cap = args.cap ?? MAX_WITHDRAW_PER_CALL;
  if (args.pending <= 0n) throw new SpendLimitError("nothing to withdraw for this payee");
  if (args.pending > cap) {
    throw new SpendLimitError(
      `withdrawal ${formatUnits(args.pending, 6)} USDC exceeds the per-call cap of ${formatUnits(cap, 6)} USDC`,
    );
  }
}
