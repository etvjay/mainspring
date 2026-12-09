// Arc client. Two guards live here by construction:
//   1. every write estimates gas and applies a safety multiplier, failing loudly if the
//      estimate is unusable (eth_estimateGas under-reports this registry by ~3x);
//   2. attestations always read actionSequence from the chain instead of assuming it.
import { createPublicClient, createWalletClient, http, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync, existsSync } from "node:fs";
import { ARC } from "../config.mjs";

export class GasEstimationError extends Error {}

const chain = {
  id: ARC.chainId,
  name: "Arc",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: [ARC.rpc] } },
};

export const ATTESTATION_TYPES = {
  EventAttestation: [
    { name: "eventId", type: "bytes32" },
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "actionSequence", type: "uint64" },
    { name: "deadline", type: "uint64" },
  ],
};

export function deploymentPath() {
  return "data/deployment.json";
}

export function loadDeployment() {
  if (!existsSync(deploymentPath())) return null;
  return JSON.parse(readFileSync(deploymentPath(), "utf8"));
}

export function createArc({ rpc = ARC.rpc } = {}) {
  const pub = createPublicClient({ chain, transport: http(rpc) });
  const artifact = JSON.parse(readFileSync("build/MilestoneRegistry.json", "utf8"));
  const deployment = loadDeployment();

  const walletFor = (privateKey) => createWalletClient({ account: privateKeyToAccount(privateKey), chain, transport: http(rpc) });

  async function send(privateKey, params) {
    const account = privateKeyToAccount(privateKey);
    let estimate;
    try {
      estimate = await pub.estimateGas({ account: account.address, ...params, value: 0n });
    } catch (e) {
      throw new GasEstimationError(`gas estimation reverted for ${params.functionName}: ${e.shortMessage ?? e.message}`);
    }
    if (estimate === undefined || estimate === 0n) throw new GasEstimationError(`empty gas estimate for ${params.functionName}`);
    const gas = estimate * 4n + 200_000n > 300_000n ? estimate * 4n + 200_000n : 300_000n; // Arc under-reports this registry ~4x; floor covers it
    const hash = await walletFor(privateKey).writeContract({ ...params, gas, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 0n });
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error(`${params.functionName} reverted onchain (${hash})`);
    return { hash, gasUsed: Number(rc.gasUsed), logs: rc.logs };
  }

  return {
    pub,
    artifact,
    deployment,
    contract: deployment?.registry ?? null,
    async registerAgreement(privateKey, args) {
      return send(privateKey, {
        address: this.contract,
        abi: artifact.abi,
        functionName: "registerAgreement",
        args: [args.agreementId, args.contractor, args.verifier, args.policyHash, args.policyVersion, args.milestoneCount, args.amountPerMilestone, args.agreementEnd, args.termEpochs],
      });
    },
    async openMilestone(privateKey, agreementId, milestoneId) {
      return send(privateKey, { address: this.contract, abi: artifact.abi, functionName: "openMilestone", args: [agreementId, milestoneId] });
    },
    async submitMilestone(privateKey, agreementId, milestoneId, evidenceHash, evidenceExpiresAt) {
      return send(privateKey, { address: this.contract, abi: artifact.abi, functionName: "submitMilestone", args: [agreementId, milestoneId, evidenceHash, evidenceExpiresAt] });
    },
    async nextSequence(agreementId) {
      return pub.readContract({ address: this.contract, abi: artifact.abi, functionName: "nextSequence", args: [agreementId] });
    },
    async readAgreement(agreementId) {
      return pub.readContract({ address: this.contract, abi: artifact.abi, functionName: "agreements", args: [agreementId] });
    },
    async readMilestone(agreementId, milestoneId) {
      return pub.readContract({ address: this.contract, abi: artifact.abi, functionName: "milestones", args: [agreementId, milestoneId] });
    },
    async attest(privateKey, { eventId, agreementId, milestoneId, action, evidenceHash, deadline }) {
      // guard 2: never assume the sequence
      const actionSequence = await this.nextSequence(agreementId);
      const message = { eventId, agreementId, milestoneId, action, evidenceHash, policyHash: await this.policyHashOf(agreementId), policyVersion: await this.policyVersionOf(agreementId), actionSequence, deadline: BigInt(deadline) };
      const signature = await privateKeyToAccount(privateKey).signTypedData({
        domain: { ...ARC.eip712, chainId: ARC.chainId, verifyingContract: this.contract },
        types: ATTESTATION_TYPES,
        primaryType: "EventAttestation",
        message,
      });
      const tx = await send(privateKey, {
        address: this.contract, abi: artifact.abi, functionName: "attest",
        args: [eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, BigInt(deadline), signature],
      });
      return { ...tx, actionSequence, signature };
    },
    async policyHashOf(agreementId) {
      const a = await this.readAgreement(agreementId);
      return a[3];
    },
    async policyVersionOf(agreementId) {
      const a = await this.readAgreement(agreementId);
      return Number(a[4]);
    },
    async withdraw(privateKey) {
      return send(privateKey, { address: this.contract, abi: artifact.abi, functionName: "withdraw", args: [] });
    },
  };
}

export const eventIdOf = (s) => keccak256(toHex(String(s)));
