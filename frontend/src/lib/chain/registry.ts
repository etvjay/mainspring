/**
 * ArcMilestoneRegistry transaction boundary. The ABI and EIP-712 types come from
 * packages/shared; this module only builds the call and settles the receipt.
 */
import {
  createPublicClient,
  encodeFunctionData,
  http,
  keccak256,
  toBytes,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { getConnectorClient } from "@wagmi/core";
import { reactiveEventRegistryAbi, attestationTypedData, verdictCode } from "@reactive/shared";
import type { Agreement, Milestone } from "@/lib/api/types";
import { ARC, REGISTRY_ADDRESS, registryConfigured } from "@/config";
import { arcTestnet, wagmiConfig } from "@/lib/chain/arc";

export { verdictCode };
export const REGISTRY_ABI = reactiveEventRegistryAbi;

export const idBytes = (id: string) => keccak256(toBytes(id));

export function buildAttestationTypedData(args: {
  agreement: Agreement;
  milestone: Milestone;
  verdict: "APPROVE" | "REJECT";
  reason?: string;
  nonce?: bigint;
}) {
  const { agreement, milestone, verdict, reason = "", nonce = BigInt(Date.now()) } = args;
  const latest = milestone.evidence[milestone.evidence.length - 1];
  return attestationTypedData(
    {
      agreementId: idBytes(agreement.id),
      milestoneId: idBytes(milestone.id),
      evidenceCommitment: (latest?.evidenceCommitment ?? `0x${"0".repeat(64)}`) as Hex,
      evidenceExpiryEpoch: BigInt(latest?.expiryEpoch ?? 0),
      verdict: verdictCode(verdict),
      reason,
      nonce,
    },
    REGISTRY_ADDRESS,
  );
}

export type RegistryAction =
  | { action: "sign"; agreement: Agreement; account: Address }
  | { action: "fund"; agreement: Agreement; amountUsdc: string; account: Address }
  | {
      action: "submit";
      agreement: Agreement;
      milestone: Milestone;
      evidenceCommitment: Hex;
      expiryEpoch: number;
      account: Address;
    }
  | { action: "verify"; agreement: Agreement; milestone: Milestone; signature: Hex; account: Address }
  | {
      action: "reject";
      agreement: Agreement;
      milestone: Milestone;
      reason: string;
      signature: Hex;
      account: Address;
    };

const simulateHash = (): Hex => {
  const buf = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("")}`;
};

/**
 * Sends the registry call with the user's own key. With no deployed registry
 * (VITE_ARC_REGISTRY_ADDRESS unset) it returns a generated hash and marks the
 * result simulated, so the demo is never blocked and never claims to be onchain.
 */
type RegistryCall =
  | { functionName: "signAgreement"; args: readonly [Hex]; value: bigint }
  | { functionName: "fundAgreement"; args: readonly [Hex]; value: bigint }
  | { functionName: "submitMilestone"; args: readonly [Hex, Hex, Hex, bigint]; value: bigint }
  | { functionName: "verifyMilestone"; args: readonly [Hex, Hex, Hex]; value: bigint }
  | { functionName: "rejectMilestone"; args: readonly [Hex, Hex, string, Hex]; value: bigint };

/**
 * Sends the registry call with the user's own key. With no deployed registry
 * (VITE_ARC_REGISTRY_ADDRESS unset) it returns a generated hash and marks the
 * result simulated, so the demo is never blocked and never claims to be onchain.
 */
export async function sendRegistryAction(
  input: RegistryAction,
): Promise<{ hash: Hex; simulated: boolean }> {
  if (!registryConfigured) {
    await new Promise((resolve) => setTimeout(resolve, 850));
    return { hash: simulateHash(), simulated: true };
  }
  const call: RegistryCall = (() => {
    switch (input.action) {
      case "sign":
        return {
          functionName: "signAgreement",
          args: [idBytes(input.agreement.id)] as const,
          value: 0n,
        };
      case "fund":
        return {
          functionName: "fundAgreement",
          args: [idBytes(input.agreement.id)] as const,
          value: BigInt(Math.round(Number(input.amountUsdc) * 1e6)),
        };
      case "submit":
        return {
          functionName: "submitMilestone",
          args: [
            idBytes(input.agreement.id),
            idBytes(input.milestone.id),
            input.evidenceCommitment,
            BigInt(input.expiryEpoch),
          ] as const,
          value: 0n,
        };
      case "verify":
        return {
          functionName: "verifyMilestone",
          args: [idBytes(input.agreement.id), idBytes(input.milestone.id), input.signature] as const,
          value: 0n,
        };
      case "reject":
        return {
          functionName: "rejectMilestone",
          args: [
            idBytes(input.agreement.id),
            idBytes(input.milestone.id),
            input.reason,
            input.signature,
          ] as const,
          value: 0n,
        };
    }
  })();

  const wallet = (await getConnectorClient(wagmiConfig, {
    chainId: ARC.id,
    account: input.account,
  })) as unknown as WalletClient;

  const hash = await wallet.sendTransaction({
    account: input.account,
    chain: arcTestnet,
    to: REGISTRY_ADDRESS as Hex,
    data: encodeFunctionData({
      abi: reactiveEventRegistryAbi,
      functionName: call.functionName,
      args: call.args,
    }),
    value: call.value,
  });

  const publicClient = createPublicClient({ chain: arcTestnet, transport: http(ARC.rpcUrl) });
  await publicClient.waitForTransactionReceipt({ hash });
  return { hash, simulated: false };
}
