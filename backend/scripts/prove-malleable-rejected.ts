// Proves on the live contract that a non-canonical (high-s) attestation is rejected: signs a valid
// attestation, flips s to its secp256k1 complement, sends it with an explicit gas limit so the call
// is not caught by estimation, and reports the on-chain revert.
import { readFileSync } from "node:fs";
import {
  ARC_CHAIN,
  ATTESTATION_TYPES,
  REACTIVE_EVENT_REGISTRY_ABI,
  REGISTRY_ADDRESS,
  eip712Domain,
} from "@mainspring/shared";
import { http, type Hex, createPublicClient, createWalletClient, encodeFunctionData, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "../src/config.ts";

const chain = {
  id: ARC_CHAIN.id,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};
const pub = createPublicClient({ chain, transport: http(config.arc.rpc) });
const registry = (process.env.REGISTRY_ADDRESS ?? REGISTRY_ADDRESS) as Hex;
const keys = JSON.parse(readFileSync(`${config.dataDir}/keys.json`, "utf8")) as Record<string, string>;

const agreementId = process.argv[2] as Hex;
const stageId = Number(process.argv[3] ?? 0);
if (!agreementId) throw new Error("usage: prove-malleable-rejected.ts <agreementId> [stageId]");

const abi = REACTIVE_EVENT_REGISTRY_ABI;
const read = async (functionName: string, args: readonly unknown[] = []) =>
  pub.readContract({ address: registry, abi, functionName, args } as never);

const stage = (await read("stages", [agreementId, stageId])) as readonly unknown[];
const evidenceHash = stage[2] as Hex;
const agreement = (await read("agreements", [agreementId])) as readonly unknown[];
const policyHash = agreement[3] as Hex;
const policyVersion = Number(agreement[4]);
const actionSequence = (await read("nextSequence", [agreementId])) as bigint;
const evidenceExpiresAt = Number(stage[3]);

const verifier = privateKeyToAccount(keys.verifier as Hex);
const message = {
  eventId: keccak256(toHex(`malleable-proof:${Date.now()}`)),
  agreementId,
  milestoneId: stageId,
  action: 1,
  evidenceHash,
  policyHash,
  policyVersion,
  actionSequence,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
};

const signature = await verifier.signTypedData({
  domain: eip712Domain(registry),
  types: ATTESTATION_TYPES,
  primaryType: "EventAttestation",
  message,
});

const sig = Buffer.from(signature.slice(2), "hex");
const r = sig.subarray(0, 32);
let s = BigInt(`0x${sig.subarray(32, 64).toString("hex")}`);
const v = sig[64] as number;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
s = N - s;
const malleable =
  `0x${r.toString("hex")}${s.toString(16).padStart(64, "0")}${(v === 27 ? 28 : 27).toString(16).padStart(2, "0")}` as Hex;

const data = encodeFunctionData({
  abi,
  functionName: "attest",
  args: [
    {
      eventId: message.eventId,
      agreementId,
      milestoneId: stageId,
      action: 1,
      evidenceHash,
      actionSequence,
      deadline: message.deadline,
    },
    malleable,
  ],
});

const wallet = createWalletClient({ account: verifier, chain, transport: http(config.arc.rpc) });
const hash = await wallet.sendTransaction({
  to: registry,
  data,
  gas: 400_000n,
  maxFeePerGas: config.arc.maxFeePerGas,
  maxPriorityFeePerGas: 0n,
});
const receipt = await pub.waitForTransactionReceipt({ hash });

// Replay the same call to read the revert data the transaction died with.
let revertReason = "none";
try {
  await pub.call({
    account: verifier,
    to: registry,
    data,
    gas: 400_000n,
  });
  revertReason = "call succeeded — unexpected";
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  revertReason = message.split("\n")[0] ?? message;
}

console.log(
  JSON.stringify(
    {
      registry,
      agreementId,
      stageId,
      evidenceHash,
      evidenceExpiresAt,
      actionSequence: actionSequence.toString(),
      txHash: hash,
      status: receipt.status,
      gasUsed: Number(receipt.gasUsed),
      blockNumber: Number(receipt.blockNumber),
      revertReason,
      canonicalSignature: signature,
      malleableSignature: malleable,
    },
    null,
    2,
  ),
);
