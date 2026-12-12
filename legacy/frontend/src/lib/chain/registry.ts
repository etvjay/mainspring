/**
 * ReactiveEventRegistry boundary: the only place that knows how the console
 * talks to the contract. ABIs and EIP-712 types come from packages/shared.
 */
import {
  type Abi,
  createPublicClient,
  encodeFunctionData,
  http,
  keccak256,
  parseUnits,
  toBytes,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ACTION,
  ENVELOPE_SCHEMA_VERSION,
  FLAG_RELEASE_ON_APPROVAL,
  STAGE_STATE,
  STAGE_STATE_LABEL,
  attestationTypedData,
  computeEventId,
  reactiveEventRegistryAbi,
  type RegistryAgreement,
  type RegistryAttestation,
  type RegistryStage,
} from "@mainspring/shared";
import { ARC, REGISTRY_ADDRESS } from "@/config";
import { arcTestnet, wagmiConfig } from "@/lib/chain/arc";
import { injectedWalletClient, walletFailure } from "@/lib/chain/wallet";

export const REGISTRY_ABI = reactiveEventRegistryAbi;
export const registryConfigured = Boolean(REGISTRY_ADDRESS);
/** Offline demo switch. The live registry is the default. */
export const simulateTransactions = import.meta.env.VITE_SIMULATE_TX === "true";

export const USDC_ABI = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

/** UTF-8 of a free-form id hashed to bytes32. Not for ids that are already bytes32 — use agreementIdBytes. */
export const idBytes = (id: string) => keccak256(toBytes(id));

/**
 * Agreement ids arriving from the API are already the registry's bytes32. Hashing one again produces a
 * different key and every read returns nothing (a silent empty page, not an error), so only strings that
 * are not bytes32 get hashed.
 */
export const agreementIdBytes = (id: string): Hex => (BYTES32.test(id) ? (id as Hex) : keccak256(toBytes(id)));

export function attestationDeadline(secondsFromNow = 3_600): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + secondsFromNow);
}

export const usdc6 = (amount: string | number) => parseUnits(String(amount), 6);

export const publicClient = createPublicClient({
  chain: arcTestnet,
  transport: http(ARC.rpcUrl),
});

export type SignerSource = "wallet" | "local" | "service";
export interface TxSigner {
  address: Address;
  source: SignerSource;
}

const demoKeys: [string | undefined, Address | undefined][] = [
  [import.meta.env.VITE_DEMO_CLIENT_KEY as string | undefined, import.meta.env.VITE_DEMO_CLIENT_ADDRESS as Address | undefined],
  [import.meta.env.VITE_DEMO_CONTRACTOR_KEY as string | undefined, import.meta.env.VITE_DEMO_CONTRACTOR_ADDRESS as Address | undefined],
  [import.meta.env.VITE_DEMO_VERIFIER_KEY as string | undefined, import.meta.env.VITE_DEMO_VERIFIER_ADDRESS as Address | undefined],
];

/** True when this build holds a signable local demo key for the party. */
export function hasLocalKey(account: Address) {
  return Boolean(localAccountFor(account));
}

/** A gitignored demo key for this exact party, else null so the injected wallet signs. */
function localAccountFor(account: Address) {
  const match = demoKeys.find(([, address]) => address && address.toLowerCase() === account.toLowerCase());
  return match?.[0] ? privateKeyToAccount(match[0] as Hex) : null;
}

/**
 * Signs EIP-712 data with the party's own gitignored demo key, and returns null when this build
 * holds no key for that address so the caller can fall back to the injected wallet.
 */
export async function signTypedDataWithLocalKey(account: Address, typedData: unknown): Promise<Hex | null> {
  const signer = localAccountFor(account);
  if (!signer) return null;
  return signer.signTypedData(typedData as Parameters<typeof signer.signTypedData>[0]);
}

/**
 * The signer for a party this build holds no key for: the injected wallet, as a real wallet
 * client. A base client reads but cannot write, which is why this must never be built from
 * `getConnectorClient` alone — see lib/chain/wallet.ts and its regression test.
 */
async function walletClient(account?: Address) {
  return injectedWalletClient(wagmiConfig, account);
}

function simulatedHash(): Hex {
  const buf = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Measured floors on the hardened registry; only used when estimation fails. */
export const GAS_FLOORS: Record<string, bigint> = {
  registerAgreement: 350_000n,
  openStage: 120_000n,
  submitEvidence: 180_000n,
  attest: 180_000n,
  withdraw: 120_000n,
  approve: 80_000n,
};

export const GAS_PADDING_PERCENT = 25n;

async function estimateGasWithPadding(input: {
  to: Address;
  abi: readonly unknown[];
  functionName: string;
  args: readonly unknown[];
  account: Address;
  value?: bigint;
}): Promise<bigint> {
  const floor = GAS_FLOORS[input.functionName] ?? 200_000n;
  try {
    const estimate = await publicClient.estimateGas({
      account: input.account,
      to: input.to,
      data: encodeFunctionData({ abi: input.abi as Abi, functionName: input.functionName as never, args: input.args as never }),
      value: input.value ?? 0n,
    });
    const padded = (estimate * (100n + GAS_PADDING_PERCENT)) / 100n;
    return padded > floor ? padded : floor;
  } catch {
    return floor;
  }
}

async function sendCall(input: {
  to: Address;
  abi: readonly unknown[];
  functionName: string;
  args: readonly unknown[];
  account: Address;
  value?: bigint;
  gas?: bigint;
}): Promise<{ hash: Hex; simulated: boolean; signer: TxSigner }> {
  const signer: TxSigner = { address: input.account, source: "wallet" };
  if (!registryConfigured || simulateTransactions) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return { hash: simulatedHash(), simulated: true, signer };
  }
  const local = localAccountFor(input.account);
  const wallet = local
    ? (createWalletClient({ account: local, chain: arcTestnet, transport: http(ARC.rpcUrl) }) as unknown as WalletClient)
    : await walletClient(input.account);
  if (local) signer.source = "local";
  const data = encodeFunctionData({
    abi: input.abi as Abi,
    functionName: input.functionName as never,
    args: input.args as never,
  });
  let hash: Hex;
  try {
    hash = await wallet.sendTransaction({
      account: local ?? input.account,
      chain: arcTestnet,
      to: input.to,
      data,
      value: input.value ?? 0n,
      // Arc's eth_fillTransaction loses the caller (the registry sees address(0)
      // and reverts NotPayee), so the fill must be skipped — but a flat cap
      // under-estimates registerAgreement and runs out of gas. Estimate here and
      // pad; the floor only covers an estimate that itself reverts.
      gas: input.gas ?? (await estimateGasWithPadding(input)),
    });
  } catch (error) {
    // A wallet refusal is not a contract failure: say what the person can do next.
    throw local ? error : walletFailure(error);
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`Arc rejected this transaction (status: ${receipt.status}). Nothing changed on chain.`);
  }
  return { hash, simulated: false, signer };
}

export async function approveUsdc(amount: bigint, account: Address) {
  return sendCall({
    to: ARC.erc20Usdc,
    abi: USDC_ABI,
    functionName: "approve",
    args: [REGISTRY_ADDRESS, amount],
    account,
  });
}

export async function readAllowance(owner: Address) {
  return publicClient.readContract({
    address: ARC.erc20Usdc,
    abi: USDC_ABI,
    functionName: "allowance",
    args: [owner, REGISTRY_ADDRESS],
  });
}

export async function registerAgreement(input: {
  agreementId: Hex;
  payee: Address;
  verifier: Address;
  policyHash: Hex;
  policyVersion: number;
  termEpochs: number;
  agreementEnd: number;
  amounts: bigint[];
  releaseOnApproval: boolean;
  account: Address;
}) {
  return sendCall({
    to: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "registerAgreement",
    args: [
      input.agreementId,
      input.payee,
      input.verifier,
      {
        policyHash: input.policyHash,
        policyVersion: input.policyVersion,
        termEpochs: input.termEpochs,
        agreementEnd: BigInt(input.agreementEnd),
        flags: input.releaseOnApproval ? FLAG_RELEASE_ON_APPROVAL : 0,
        amounts: input.amounts,
      },
    ],
    account: input.account,
  });
}

export async function openStage(input: { agreementId: Hex; stageId: number; account: Address }) {
  return sendCall({
    to: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "openStage",
    args: [input.agreementId, input.stageId],
    account: input.account,
  });
}

export async function submitEvidenceTx(input: {
  agreementId: Hex;
  stageId: number;
  evidenceHash: Hex;
  evidenceExpiresAt: number;
  account: Address;
}) {
  return sendCall({
    to: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "submitEvidence",
    args: [input.agreementId, input.stageId, input.evidenceHash, BigInt(input.evidenceExpiresAt)],
    account: input.account,
  });
}

export async function attestTx(input: {
  attestation: RegistryAttestation;
  signature: Hex;
  account: Address;
}) {
  // The calldata carries seven fields; policyHash/policyVersion are signed into the EIP-712
  // digest and read from the stored agreement on chain, so they are not part of the struct.
  const { eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline } = input.attestation;
  return sendCall({
    to: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "attest",
    args: [{ eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline }, input.signature],
    account: input.account,
  });
}

/** Policy hash and version as the registry stored them — the values a signature must cover. */
export async function readPolicy(agreementId: Hex): Promise<{ policyHash: Hex; policyVersion: number }> {
  const agreement = await publicClient.readContract({
    address: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "agreements",
    args: [agreementId],
  });
  const tuple = agreement as unknown as { policyHash: Hex; policyVersion: number } & readonly unknown[];
  return {
    policyHash: (tuple.policyHash ?? (tuple as unknown as Hex[])[3]) as Hex,
    policyVersion: Number(tuple.policyVersion ?? (tuple as unknown as number[])[4]),
  };
}

/** Dry-run an attestation so a bad signature never reaches the chain. */
export async function canAttest(
  attestation: RegistryAttestation,
  signature: Hex,
  account: Address,
): Promise<boolean> {
  try {
    await publicClient.simulateContract({
      address: REGISTRY_ADDRESS,
      abi: REGISTRY_ABI,
      functionName: "attest",
      args: [attestation, signature],
      account,
    });
    return true;
  } catch {
    return false;
  }
}

/** Signs an attestation with the party's own local key; null when this build holds no such key. */
export async function signAttestationLocally(
  account: Address,
  typed: ReturnType<typeof attestationTypedData>,
): Promise<Hex | null> {
  const local = localAccountFor(account);
  if (!local) return null;
  return local.signTypedData(typed);
}

export async function withdrawTx(account: Address) {
  return sendCall({
    to: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "withdraw",
    args: [],
    account,
  });
}

/** Who actually sent an already-mined transaction, read from Arc. */
export async function txSender(hash: Hex): Promise<TxSigner> {
  try {
    const transaction = await publicClient.getTransaction({ hash });
    return { address: transaction.from, source: "service" };
  } catch {
    return { address: "0x0000000000000000000000000000000000000000", source: "service" };
  }
}

/* ------------------------------ typed reads ------------------------------ */

export async function readAgreement(agreementId: Hex): Promise<RegistryAgreement | null> {
  const raw = await publicClient.readContract({
    address: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "agreements",
    args: [agreementId],
  });
  const [payer, payee, verifier, policyHash, policyVersion, stageCount, termEpochs, agreementEnd, createdAt, flags, active] =
    raw as readonly [Address, Address, Address, Hex, number, number, number, bigint, bigint, number, boolean];
  if (!active) return null;
  const completedAt = await publicClient.readContract({
    address: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "completedAt",
    args: [agreementId],
  });
  return {
    payer,
    payee,
    verifier,
    policyHash,
    policyVersion,
    stageCount,
    termEpochs,
    agreementEnd: Number(agreementEnd),
    createdAt: Number(createdAt),
    flags,
    active,
    completedAt: Number(completedAt),
  };
}

export async function readStage(agreementId: Hex, stageId: number): Promise<RegistryStage | null> {
  try {
    const raw = await publicClient.readContract({
      address: REGISTRY_ADDRESS,
      abi: REGISTRY_ABI,
      functionName: "stages",
      args: [agreementId, stageId],
    });
    const [state, amount, evidenceHash, evidenceExpiresAt, submittedAt] = raw as readonly [
      number,
      bigint,
      Hex,
      bigint,
      bigint,
    ];
    return {
      state: state as RegistryStage["state"],
      amount,
      evidenceHash,
      evidenceExpiresAt: Number(evidenceExpiresAt),
      submittedAt: Number(submittedAt),
    };
  } catch {
    return null;
  }
}

export async function readPendingWithdrawals(who: Address): Promise<bigint> {
  try {
    return await publicClient.readContract({
      address: REGISTRY_ADDRESS,
      abi: REGISTRY_ABI,
      functionName: "pendingWithdrawals",
      args: [who],
    });
  } catch {
    return 0n;
  }
}

export async function readNextSequence(agreementId: Hex): Promise<bigint> {
  return publicClient.readContract({
    address: REGISTRY_ADDRESS,
    abi: REGISTRY_ABI,
    functionName: "nextSequence",
    args: [agreementId],
  });
}

export async function readRegistryMeta() {
  const [domainSeparator, attestationTypehash, usdc, maxStages, maxTermEpochs, disputeTail, actionApprove, actionReject] =
    await Promise.all([
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "domainSeparator" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "ATTESTATION_TYPEHASH" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "usdc" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "MAX_STAGES" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "MAX_TERM_EPOCHS" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "DISPUTE_TAIL" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "ACTION_APPROVE" }),
      publicClient.readContract({ address: REGISTRY_ADDRESS, abi: REGISTRY_ABI, functionName: "ACTION_REJECT" }),
    ]);
  return {
    domainSeparator,
    attestationTypehash,
    usdc,
    maxStages: Number(maxStages),
    maxTermEpochs: Number(maxTermEpochs),
    disputeTail: Number(disputeTail),
    actionApprove: Number(actionApprove),
    actionReject: Number(actionReject),
  };
}

export { ACTION, STAGE_STATE, STAGE_STATE_LABEL };

/**
 * The event id the verifier commits to (spec v0.2 §5 rule 7): `computeEventId` over the
 * canonical committed fields, the same preimage the recorder recomputes from the receipt log.
 *
 * `previousEventId` is the head of the agreement's chain-derived history, which only a reader of
 * Arc can know — the console cannot mint this id from local state, so it takes the head the
 * service derived from the chain and hashes it here rather than inventing an id.
 */
export function attestationEventId(input: {
  agreementId: Hex;
  stageId: number;
  action: 1 | 2;
  evidenceHash: Hex;
  policyHash: Hex;
  policyVersion: number;
  actionSequence: bigint | number;
  previousEventId: Hex | null;
}): Hex {
  return computeEventId({
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    agreementId: input.agreementId,
    milestoneId: input.stageId,
    eventType: input.action === 1 ? "MILESTONE_VERIFIED" : "MILESTONE_REJECTED",
    actionSequence: Number(input.actionSequence),
    evidenceCommitment: input.evidenceHash,
    previousEventId: input.previousEventId,
    policyHash: input.policyHash,
    policyVersion: input.policyVersion,
  });
}

/**
 * Typed data for an attestation whose `eventId` was derived by `attestationEventId`. The id is
 * taken verbatim: signing a locally-invented id is the defect this signature exists to prevent.
 */
export function buildAttestationTypedData(input: {
  eventId: Hex;
  agreementId: Hex;
  stageId: number;
  action: 1 | 2;
  evidenceHash: Hex;
  policyHash: Hex;
  policyVersion: number;
  actionSequence: bigint;
  deadline: bigint;
}) {
  return attestationTypedData(
    {
      eventId: input.eventId,
      agreementId: input.agreementId,
      milestoneId: input.stageId,
      action: input.action,
      evidenceHash: input.evidenceHash,
      policyHash: input.policyHash,
      policyVersion: input.policyVersion,
      actionSequence: input.actionSequence,
      deadline: input.deadline,
    },
    REGISTRY_ADDRESS,
  );
}
