import { ARC_CHAIN, ATTESTATION_TYPES, REACTIVE_EVENT_REGISTRY_ABI, eip712Domain } from "@mainspring/shared";
/**
 * Arc client.
 *
 * Two guards live here by construction:
 *  1. every write estimates gas and applies a safety multiplier, throwing GasEstimationError
 *     instead of sending an under-gassed transaction (Arc under-reports this registry ~4x);
 *  2. attestations always read `actionSequence` from the chain instead of assuming it.
 */
import { http, createPublicClient, createWalletClient } from "viem";
import type { Abi, Account, PublicClient, WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config.ts";

export class GasEstimationError extends Error {}

export interface ContractCall {
  address: `0x${string}`;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

export interface TxResult {
  hash: `0x${string}`;
  gasUsed: number;
}

const chain = {
  id: ARC_CHAIN.id,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};

export class ArcClient {
  readonly pub: PublicClient;
  readonly address: `0x${string}`;

  constructor(registry: `0x${string}`) {
    this.address = registry;
    this.pub = createPublicClient({ chain, transport: http(config.arc.rpc) }) as PublicClient;
  }

  private wallet(key: `0x${string}`): { client: WalletClient; account: Account } {
    const account = privateKeyToAccount(key);
    return { client: createWalletClient({ account, chain, transport: http(config.arc.rpc) }) as WalletClient, account };
  }

  /** Gas guard: never send an under-gassed tx; fail loudly instead. */
  async send(key: `0x${string}`, call: ContractCall): Promise<TxResult> {
    const { client, account } = this.wallet(key);
    let estimate: bigint;
    try {
      estimate = await this.pub.estimateContractGas({ ...call, account });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GasEstimationError(`gas estimation reverted for ${call.functionName}: ${message}`);
    }
    if (estimate <= 0n) throw new GasEstimationError(`empty gas estimate for ${call.functionName}`);
    const withMargin = estimate * 4n + 200_000n;
    const gas = withMargin > 300_000n ? withMargin : 300_000n;
    const hash = await client.writeContract({
      ...call,
      account,
      chain,
      gas,
      maxFeePerGas: config.arc.maxFeePerGas,
      maxPriorityFeePerGas: 0n,
    });
    const receipt = await this.pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${call.functionName} reverted onchain (${hash})`);
    return { hash, gasUsed: Number(receipt.gasUsed) };
  }

  /** The policy is registration data: stage count, per-stage amounts and release semantics. */
  registerAgreement(
    key: `0x${string}`,
    args: {
      agreementId: `0x${string}`;
      payee: `0x${string}`;
      verifier: `0x${string}`;
      policy: {
        policyHash: `0x${string}`;
        policyVersion: number;
        termEpochs: number;
        agreementEnd: bigint;
        flags: number;
        amounts: bigint[];
      };
    },
  ): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "registerAgreement",
      args: [args.agreementId, args.payee, args.verifier, args.policy],
    });
  }

  openStage(key: `0x${string}`, agreementId: `0x${string}`, stageId: number): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "openStage",
      args: [agreementId, stageId],
    });
  }

  submitEvidence(
    key: `0x${string}`,
    agreementId: `0x${string}`,
    stageId: number,
    evidenceHash: `0x${string}`,
    evidenceExpiresAt: bigint,
  ): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "submitEvidence",
      args: [agreementId, stageId, evidenceHash, evidenceExpiresAt],
    });
  }

  /** Payer's USDC balance, used by the spend guard before any escrow is approved. */
  async usdcBalance(holder: `0x${string}`): Promise<bigint> {
    return (await this.pub.readContract({
      address: config.arc.usdc,
      abi: [
        {
          name: "balanceOf",
          type: "function",
          stateMutability: "view",
          inputs: [{ name: "account", type: "address" }],
          outputs: [{ type: "uint256" }],
        },
      ] as unknown as Abi,
      functionName: "balanceOf",
      args: [holder],
    })) as bigint;
  }

  /** What the payee can currently pull, used by the withdrawal spend guard. */
  async pendingWithdrawals(payee: `0x${string}`): Promise<bigint> {
    return (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "pendingWithdrawals",
      args: [payee],
    })) as bigint;
  }

  /** Stage state as the chain holds it: 1 LOCKED, 2 OPEN, 3 SUBMITTED, 4 SETTLED, 5 REJECTED. */
  async stageState(agreementId: `0x${string}`, stageId: number): Promise<{ state: number; evidenceHash: string }> {
    const stage = (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "stages",
      args: [agreementId, stageId],
    })) as readonly unknown[];
    return { state: Number(stage[0]), evidenceHash: String(stage[2]) };
  }

  /** Per-stage escrowed amount, the piece of policy a chain-derived record cannot get from the event. */
  async stageAmount(agreementId: `0x${string}`, stageId: number): Promise<bigint> {
    const stage = (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "stages",
      args: [agreementId, stageId],
    })) as readonly unknown[];
    return BigInt(String(stage[1] ?? 0));
  }

  async nextSequence(agreementId: `0x${string}`): Promise<bigint> {
    return (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "nextSequence",
      args: [agreementId],
    })) as bigint;
  }

  /** The parties and policy as registration data: who may attest, and which policy they attest under. */
  async agreementOf(agreementId: `0x${string}`): Promise<{
    payer: `0x${string}`;
    payee: `0x${string}`;
    verifier: `0x${string}`;
    policyHash: `0x${string}`;
    policyVersion: number;
    stageCount: number;
    active: boolean;
  }> {
    const agreement = (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "agreements",
      args: [agreementId],
    })) as readonly unknown[];
    return {
      payer: agreement[0] as `0x${string}`,
      payee: agreement[1] as `0x${string}`,
      verifier: agreement[2] as `0x${string}`,
      policyHash: agreement[3] as `0x${string}`,
      policyVersion: Number(agreement[4]),
      stageCount: Number(agreement[5]),
      active: Boolean(agreement[10]),
    };
  }

  async policyOf(agreementId: `0x${string}`): Promise<{ hash: `0x${string}`; version: number }> {
    const agreement = (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "agreements",
      args: [agreementId],
    })) as readonly unknown[];
    return { hash: agreement[3] as `0x${string}`, version: Number(agreement[4]) };
  }

  /** Sequence is read from chain, never assumed. */
  async attest(
    key: `0x${string}`,
    args: {
      eventId: `0x${string}`;
      agreementId: `0x${string}`;
      milestoneId: number;
      action: number;
      evidenceHash: `0x${string}`;
      deadline: bigint;
    },
  ): Promise<TxResult & { actionSequence: bigint }> {
    const actionSequence = await this.nextSequence(args.agreementId);
    const policy = await this.policyOf(args.agreementId);
    const account = privateKeyToAccount(key);
    const signature = await account.signTypedData({
      domain: eip712Domain(this.address),
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation",
      message: {
        eventId: args.eventId,
        agreementId: args.agreementId,
        milestoneId: args.milestoneId,
        action: args.action,
        evidenceHash: args.evidenceHash,
        policyHash: policy.hash,
        policyVersion: policy.version,
        actionSequence,
        deadline: args.deadline,
      },
    });
    const tx = await this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "attest",
      args: [
        {
          eventId: args.eventId,
          agreementId: args.agreementId,
          milestoneId: args.milestoneId,
          action: args.action,
          evidenceHash: args.evidenceHash,
          actionSequence,
          deadline: args.deadline,
        },
        signature,
      ],
    });
    return { ...tx, actionSequence };
  }

  withdraw(key: `0x${string}`): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "withdraw",
      args: [],
    });
  }
}
