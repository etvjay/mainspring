import { useQuery } from "@tanstack/react-query";
import { formatUnits, type Address, type Hex } from "viem";
import { STAGE_STATE_LABEL, toUnixSeconds, type MilestoneState, type RegistryStage } from "@mainspring/shared";
import type { Agreement, Milestone } from "@/lib/api/types";
import {
  agreementIdBytes,
  idBytes,
  readAgreement,
  readPendingWithdrawals,
  readRegistryMeta,
  registryConfigured,
  readStage,
} from "@/lib/chain/registry";
import { registryConfigured as configured } from "@/config";

export function useOnChainAgreement(agreementId?: string, stageCount?: number) {
  return useQuery({
    queryKey: ["onchain-agreement", agreementId, stageCount ?? 0],
    enabled: Boolean(agreementId) && configured,
    queryFn: async () => {
      const id = agreementIdBytes(agreementId!);
      const agreement = await readAgreement(id);
      const stages = agreement
        ? await Promise.all(
            Array.from({ length: agreement.stageCount }, (_, index) => readStage(id, index)),
          )
        : [];
      return { agreement, stages };
    },
    refetchInterval: 6_000,
    staleTime: 2_000,
    retry: 1,
  });
}

export function usePendingWithdrawals(address?: Address) {
  return useQuery({
    queryKey: ["pending-withdrawals", address],
    enabled: Boolean(address) && configured,
    queryFn: () => readPendingWithdrawals(address!),
    refetchInterval: 8_000,
  });
}

export function useRegistryMeta() {
  return useQuery({
    queryKey: ["registry-meta"],
    enabled: configured,
    queryFn: readRegistryMeta,
    staleTime: 60_000,
    retry: 1,
  });
}

/** Merge the registry's authoritative stage state over the index's metadata. */
export function withChainState(
  milestones: Milestone[],
  chainStages?: (RegistryStage | null)[] | null,
): Milestone[] {
  if (!chainStages?.length) return milestones;
  return milestones.map((milestone) => {
    const chain = chainStages[milestone.index];
    if (!chain) return milestone;
    const state: MilestoneState = STAGE_STATE_LABEL[chain.state];
    const amount = chain.amount > 0n ? Number(formatUnits(chain.amount, 6)).toFixed(2) : milestone.amountUsdc;
    // The registry's evidenceExpiresAt is normative for the countdown, so it overrides whatever the
    // index holds (which may be stale, and is in milliseconds on rows written before the unit fix).
    const chainExpiry = toUnixSeconds(chain.evidenceExpiresAt);
    const evidence =
      chainExpiry > 0
        ? milestone.evidence.map((item) => ({ ...item, retentionExpiresAt: chainExpiry }))
        : milestone.evidence;
    return { ...milestone, state, amountUsdc: amount, evidence };
  });
}

export function withChainAgreement(
  agreement: Agreement | undefined,
  chain: { stageCount: number; address?: string; createdAt?: number; completedAt?: number } | null | undefined,
  milestones: Milestone[],
): Agreement | undefined {
  if (!agreement || !chain) return agreement;
  const paid = milestones.filter((milestone) => milestone.state === "PAID").length;
  // The registry records completion; do not re-derive it from stage counts here.
  const completed = Boolean(chain.completedAt) || (paid === milestones.length && milestones.length > 0);
  return {
    ...agreement,
    state: completed ? "COMPLETED" : "ACTIVE",
    milestoneCount: chain.stageCount,
    milestonesPaid: paid,
  };
}

export const chainIds = {
  bytes: idBytes,
  registryReady: registryConfigured,
};

export type { Hex };
