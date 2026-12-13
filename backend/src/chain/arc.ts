import {
  ARC_CHAIN,
  ATTESTATION_TYPES,
  REACTIVE_EVENT_REGISTRY_ABI,
  REGISTRY_DEPLOYMENT,
  eip712Domain,
} from "@mainspring/shared";
/**
 * Arc client.
 *
 * Two guards live here by construction:
 *  1. every write estimates gas and applies a safety multiplier, throwing GasEstimationError
 *     instead of sending an under-gassed transaction (Arc under-reports this registry ~4x);
 *  2. attestations always read `actionSequence` from the chain instead of assuming it.
 */
import { http, createPublicClient, createWalletClient, decodeEventLog } from "viem";
import type { Abi, Account, Log, PublicClient, WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../config.ts";
import type { ChainLog } from "../events/envelope-history.ts";
import { readLogWindows } from "./log-window.ts";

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
  /** The block the transaction landed in, so a caller can start log reads at the agreement's birth. */
  blockNumber: number;
}

const chain = {
  id: config.arc.chainId,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};

/**
 * The block an agreement's history starts at. Testnet has a compiled deployment block; a mainnet
 * registry is deployed by the owner, so the first read walks from genesis in bounded windows and the
 * memo keeps what it has already covered.
 */
const FIRST_BLOCK = config.arc.network === "testnet" ? BigInt(REGISTRY_DEPLOYMENT.blockNumber) : 0n;

export class ArcClient {
  readonly pub: PublicClient;
  readonly address: `0x${string}`;
  /** The same address by its role, for callers that speak in registry terms. */
  readonly registry: `0x${string}`;
  readonly chainId: number = config.arc.chainId;
  readonly usdc: `0x${string}` = config.arc.usdc;

  constructor(registry: `0x${string}`) {
    this.address = registry;
    this.registry = registry;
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
    return { hash, gasUsed: Number(receipt.gasUsed), blockNumber: Number(receipt.blockNumber) };
  }

  /**
   * Per-agreement memo of decoded logs, plus the block through which they are known complete.
   *
   * Logs at a height are immutable, so an agreement's history is fetched once and then only
   * extended: a later `/evaluate` reads from the memoized tip to head instead of re-walking 25k
   * blocks from the deployment block. `throughHash` is the guard — the block hash at
   * `throughBlock`, re-read on every call. A reorg at or below the tip changes that hash, the memo
   * is dropped and the agreement is re-read from `fromBlock`; anything deeper cannot survive a
   * changed tip hash either. A restarted process has an empty memo and re-reads once.
   */
  private readonly logMemo = new Map<
    string,
    { chainId: number; throughBlock: bigint; throughHash: string; logs: ChainLog[] }
  >();
  /** Window width learned from this endpoint; a refused width becomes a ceiling for later reads. */
  private logChunk = 2_000;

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

  /**
   * The payee's countersignature. The tx sender is the signer, so the key passed here must be the
   * agreement's payee; the contract reverts NotPayee otherwise.
   */
  acceptAgreement(key: `0x${string}`, agreementId: `0x${string}`, termsHash: `0x${string}`): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "acceptAgreement",
      args: [agreementId, termsHash],
    });
  }

  /** Commits the document pack hash: the payer's transaction, once per agreement. */
  commitDocumentPack(key: `0x${string}`, agreementId: `0x${string}`, packHash: `0x${string}`): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "commitDocumentPack",
      args: [agreementId, packHash],
    });
  }

  /** The pack hash the registry stores, or zero. Reads the chain rather than the service's memory. */
  async documentPackOf(agreementId: `0x${string}`): Promise<number> {
    return Number(
      await this.pub.readContract({
        address: this.address,
        abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
        functionName: "documentPack",
        args: [agreementId],
      }),
    );
  }

  /**
   * Whether this registry enforces payee acceptance. A registry deployed before countersigning has no
   * `isAccepted`, so the call reverts and the answer is false — the run then says so instead of
   * claiming an acceptance that never happened.
   */
  async supportsAcceptance(): Promise<boolean> {
    try {
      await this.pub.readContract({
        address: this.address,
        abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
        functionName: "isAccepted",
        args: [`0x${"0".repeat(64)}`],
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Unix seconds the payee accepted, or 0. Reads the registry, never the service's own memory. */
  async acceptedAt(agreementId: `0x${string}`): Promise<number> {
    return Number(
      await this.pub.readContract({
        address: this.address,
        abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
        functionName: "acceptedAt",
        args: [agreementId],
      }),
    );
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

  /**
   * Every registry log for one agreement, decoded and stamped with its block time, in chain order.
   * `agreementId` is the first indexed topic on all six events, so one topic filter covers the whole
   * history — this is what both the live writer and a replay fold into envelopes.
   *
   * The history is read in bounded windows (the endpoint refuses ranges past ~9.3k blocks) and
   * memoized per agreement, so the second `/evaluate` for an agreement reads only the blocks mined
   * since the first. The memo is invalidated by a changed block hash at its tip — a reorg — by a
   * caller asking for an earlier `fromBlock` than the memo covers, or by a process restart.
   */
  async agreementLogs(agreementId: `0x${string}`, fromBlock = FIRST_BLOCK): Promise<ChainLog[]> {
    const id = agreementId.toLowerCase();
    const pending = this.logInflight.get(id);
    if (pending) await pending.catch(() => undefined);

    const read = this.refreshAgreementLogs(id as `0x${string}`, fromBlock);
    this.logInflight.set(id, read);
    try {
      return await read;
    } finally {
      if (this.logInflight.get(id) === read) this.logInflight.delete(id);
    }
  }

  /** Guards two callers (an evaluate and a subscriber pass) against reading one agreement twice. */
  private readonly logInflight = new Map<string, Promise<ChainLog[]>>();

  private async refreshAgreementLogs(id: `0x${string}`, fromBlock: bigint): Promise<ChainLog[]> {
    const head = await this.pub.getBlockNumber();
    let memo = this.logMemo.get(id);
    let logs: ChainLog[] = [];
    let start = fromBlock;

    if (memo && memo.chainId === config.arc.chainId && memo.throughBlock >= fromBlock) {
      const tipHash = await this.pub
        .getBlock({ blockNumber: memo.throughBlock })
        .then((block) => block.hash)
        .catch(() => null);
      if (tipHash === memo.throughHash) {
        logs = memo.logs;
        start = memo.throughBlock + 1n;
      } else {
        this.logMemo.delete(id);
        memo = undefined;
      }
    } else if (memo) {
      // The caller wants a range the memo does not start at; re-read from what it asked for.
      this.logMemo.delete(id);
      memo = undefined;
    }

    if (start > head) return logs.filter((log) => log.blockNumber >= Number(fromBlock));

    const times = new Map<number, number>();
    for (const log of logs) times.set(log.blockNumber, log.blockTimestamp);
    const windowLogs: ChainLog[] = [];
    let through: { block: bigint; hash: string } | null = null;

    const read = await readLogWindows({
      getLogs: (from, to) =>
        this.pub.getLogs({
          address: this.address,
          topics: [null, id],
          fromBlock: from,
          toBlock: to,
        } as unknown as Parameters<PublicClient["getLogs"]>[0]) as Promise<Log[]>,
      from: start,
      to: head,
      chunk: this.logChunk,
      onWindow: async (raw, window) => {
        for (const log of await this.decode(id, raw, times)) windowLogs.push(log);
        through = await this.tipOf(window.to);
      },
    });
    this.logChunk = read.chunk;

    if (read.error || read.refusal) {
      // Keep what was read (the tip is verified), then fail loudly with the range: a partial
      // history would derive event ids that disagree with the chain, which is worse than an error.
      if (through) this.rememberLogs(id, [...logs, ...windowLogs], through);
      const range = read.refusal ?? read.error;
      throw Object.assign(
        new Error(`arc ${read.refusal ? "refused" : "failed"} logs ${range?.from}-${range?.to}: ${range?.error}`),
        { status: 502 },
      );
    }

    const merged = [...logs, ...windowLogs];
    // Only claim the range this pass actually read: a stop short of head must leave the memo at the
    // last accepted window, or the next call would skip the gap.
    if (read.lastBlock !== null) {
      const tip = through ?? (await this.tipOf(read.lastBlock));
      this.rememberLogs(id, merged, tip);
    }
    return merged.filter((log) => log.blockNumber >= Number(fromBlock));
  }

  /** Decode raw logs for one agreement, resolving block times once per block. */
  private async decode(id: `0x${string}`, raw: readonly Log[], times: Map<number, number>): Promise<ChainLog[]> {
    const out: ChainLog[] = [];
    for (const log of raw) {
      // The public RPC returns the topic filter unapplied (measured 2026-12-10: a request for one
      // agreement came back with other agreements' logs), so the filter is enforced here. Without
      // this, one agreement's fold would absorb another's facts and every derived id would be wrong.
      if (String(log.topics[1] ?? "").toLowerCase() !== id) continue;
      let decoded: { eventName: string; args?: unknown };
      try {
        decoded = decodeEventLog({
          abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
          data: log.data,
          topics: log.topics,
        });
      } catch {
        continue;
      }
      const blockNumber = Number(log.blockNumber ?? 0);
      let timestamp = times.get(blockNumber);
      if (timestamp === undefined) {
        const block = await this.pub.getBlock({ blockNumber: BigInt(blockNumber) });
        timestamp = Number(block.timestamp);
        times.set(blockNumber, timestamp);
      }
      out.push({
        eventName: decoded.eventName,
        args: (decoded.args ?? {}) as Record<string, unknown>,
        blockNumber,
        logIndex: Number(log.logIndex ?? 0),
        txHash: log.transactionHash as `0x${string}`,
        blockTimestamp: timestamp,
        chainId: config.arc.chainId,
      });
    }
    return out;
  }

  private async tipOf(blockNumber: bigint): Promise<{ block: bigint; hash: string }> {
    const block = await this.pub.getBlock({ blockNumber });
    if (!block.hash) throw new Error(`arc block ${blockNumber} has no hash`);
    return { block: blockNumber, hash: block.hash };
  }

  /** Bounded so a public instance reading many agreements cannot grow without limit. */
  private static readonly LOG_MEMO_MAX = 256;

  private rememberLogs(id: `0x${string}`, logs: ChainLog[], tip: { block: bigint; hash: string }): void {
    // Re-insert so the newest entry is last, then evict the oldest.
    this.logMemo.delete(id);
    this.logMemo.set(id, {
      chainId: config.arc.chainId,
      throughBlock: tip.block,
      throughHash: tip.hash,
      logs,
    });
    while (this.logMemo.size > ArcClient.LOG_MEMO_MAX) {
      const oldest = this.logMemo.keys().next().value;
      if (oldest === undefined) break;
      this.logMemo.delete(oldest);
    }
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
      domain: eip712Domain(this.address, config.arc.chainId),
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

  /** The registry's graded typehash, read so a caller can prove it is pointed at a graded deploy. */
  async gradedTypehash(): Promise<`0x${string}`> {
    return (await this.pub.readContract({
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "GRADED_ATTESTATION_TYPEHASH",
      args: [],
    })) as `0x${string}`;
  }

  /** ERC-20 approval of the registry to pull the escrow. Arc's native USDC is a 6-decimal ERC-20. */
  approveUsdc(key: `0x${string}`, spender: `0x${string}`, amount: bigint): Promise<TxResult> {
    return this.send(key, {
      address: config.arc.usdc,
      abi: ERC20_APPROVE_ABI,
      functionName: "approve",
      args: [spender, amount],
    });
  }

  /**
   * Settles a stage for a fraction. The tuple is the contract's **nine-field** `GradedAttestation`
   * (no policyHash / policyVersion: the contract fills those from storage); the verifier's signature
   * is over the eleven-field EIP-712 struct. Signing the nine-field tuple reverts.
   */
  attestGraded(
    key: `0x${string}`,
    att: {
      eventId: `0x${string}`;
      agreementId: `0x${string}`;
      milestoneId: number;
      action: number;
      evidenceHash: `0x${string}`;
      actionSequence: bigint;
      deadline: bigint;
      releaseBps: number;
      verdictHash: `0x${string}`;
    },
    signature: `0x${string}`,
  ): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "attestGraded",
      args: [att, signature],
    });
  }

  /** The frozen v1.1 attestation path, for a rejection (which reopens the stage instead of paying). */
  attestSigned(
    key: `0x${string}`,
    att: {
      eventId: `0x${string}`;
      agreementId: `0x${string}`;
      milestoneId: number;
      action: number;
      evidenceHash: `0x${string}`;
      actionSequence: bigint;
      deadline: bigint;
    },
    signature: `0x${string}`,
  ): Promise<TxResult> {
    return this.send(key, {
      address: this.address,
      abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
      functionName: "attest",
      args: [att, signature],
    });
  }
}

const ERC20_APPROVE_ABI = [
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as unknown as Abi;
