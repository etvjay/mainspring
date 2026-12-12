import type { Agreement, Milestone } from "@/lib/api/types";

/** USDC still held by the registry: funded minus already released, per agreement. */
export function escrowHeld(agreements: Pick<Agreement, "fundedUsdc" | "paidUsdc">[]): number {
  return agreements.reduce((sum, agreement) => sum + Number(agreement.fundedUsdc) - Number(agreement.paidUsdc), 0);
}

/** Value sitting with a verifier, i.e. submitted and not yet attested. */
export function awaitingValue(milestones: Pick<Milestone, "state" | "amountUsdc">[]): number {
  return milestones
    .filter((milestone) => milestone.state === "SUBMITTED")
    .reduce((sum, milestone) => sum + Number(milestone.amountUsdc), 0);
}

export function settledValue(agreements: Pick<Agreement, "paidUsdc">[]): number {
  return agreements.reduce((sum, agreement) => sum + Number(agreement.paidUsdc), 0);
}
