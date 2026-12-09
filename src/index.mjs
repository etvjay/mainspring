import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { keccak256, toHex, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { createApi } from "./api/server.mjs";
import { createArc } from "./chain/arc.mjs";
import { SealRegistry } from "./seal/principal.mjs";
import { createWalrus } from "./walrus/uploader.mjs";
import { Subscriber } from "./subscriber.mjs";
import { verifyMilestone as runVerification } from "./verifier/engine.mjs";
import { buildManifest, manifestBytes, evidenceHashOf } from "./evidence/manifest.mjs";
import { ARC, LIMITS, PORT, SUI, WALRUS } from "./config.mjs";
import { data, getAgreement, putAgreement, save, load } from "./store.mjs";

load();

const keys = JSON.parse(readFileSync("data/keys.json", "utf8"));
const arc = createArc();
const seal = new SealRegistry();
const suiKeypair = Ed25519Keypair.fromSecretKey(readFileSync(keys.suiKeyFile, "utf8").trim());
const walrus = createWalrus({ keypair: suiKeypair });
const subscriber = new Subscriber({ arc, walrus });

const now = () => Math.floor(Date.now() / 1000);

async function createSealPolicy({ commitment, members }) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${SUI.packageId}::policy::new_policy`,
    arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.pure.vector("address", members)],
  });
  tx.setGasBudget(80_000_000n);
  const res = await seal.suiClient.core.signAndExecuteTransaction({ transaction: tx, signer: suiKeypair, include: { effects: true, objectTypes: true } });
  const created = (res.Transaction ?? res).effects?.changedObjects?.find((c) => c.idOperation === "Created" || c.outputOwner?.$kind === "Shared");
  const policyObjectId = created?.objectId ?? (res.objectChanges ?? []).find((c) => c.type === "created")?.objectId;
  if (!policyObjectId) throw new Error("could not determine EvidencePolicy object id");
  return policyObjectId;
}

const handlers = {
  arc,
  get contract() { return arc.contract; },

  async createAgreement(_params, body) {
    const termEpochs = Number(body.termEpochs ?? 53);
    if (termEpochs < 1 || termEpochs > LIMITS.maxTermEpochs) throw Object.assign(new Error(`termEpochs must be 1..${LIMITS.maxTermEpochs}`), { status: 400 });
    const agreementEndDays = Number(body.agreementEndDays ?? 10);
    const agreementEnd = BigInt(now() + agreementEndDays * 86400);
    const agreementId = keccak256(toHex(`${body.title ?? "agreement"}:${Date.now()}`));
    const policyVersion = 1;
    const commitment = Buffer.from(keccak256(toHex(`${agreementId}:policy:v${policyVersion}`)).slice(2), "hex");

    const policyObjectId = await createSealPolicy({ commitment, members: [body.contractorSui ?? suiKeypair.toSuiAddress(), body.verifierSui ?? suiKeypair.toSuiAddress()] });
    const policyHash = keccak256(toHex(`${SUI.packageId}:v${policyVersion}`));

    // escrow: client approves then registers
    const amount = parseUnits(String(body.amountPerMilestone ?? "1"), 6);
    const { createWalletClient, http } = await import("viem");
    const clientWallet = createWalletClient({
      account: privateKeyToAccount(keys.client),
      chain: { id: ARC.chainId, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: { default: { http: [ARC.rpc] } } },
      transport: http(ARC.rpc),
    });
    const approveHash = await clientWallet.writeContract({
      address: ARC.usdc,
      abi: [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] }],
      functionName: "approve",
      args: [arc.contract, amount * BigInt(body.milestoneCount ?? 2)],
      gas: 120_000n,
      maxFeePerGas: 30_000_000_000n,
      maxPriorityFeePerGas: 0n,
    });
    await arc.pub.waitForTransactionReceipt({ hash: approveHash });

    const reg = await arc.registerAgreement(keys.client, {
      agreementId,
      contractor: privateKeyToAccount(keys.contractor).address,
      verifier: privateKeyToAccount(keys.verifier).address,
      policyHash,
      policyVersion,
      milestoneCount: Number(body.milestoneCount ?? 2),
      amountPerMilestone: amount,
      agreementEnd,
      termEpochs,
    });

    const agreement = {
      agreementId,
      title: body.title ?? "untitled",
      client: privateKeyToAccount(keys.client).address,
      contractor: privateKeyToAccount(keys.contractor).address,
      verifier: privateKeyToAccount(keys.verifier).address,
      milestoneCount: Number(body.milestoneCount ?? 2),
      amountPerMilestone: amount.toString(),
      termEpochs,
      agreementEnd: Number(agreementEnd),
      policyHash,
      policyVersion,
      rule: body.rule ?? { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }] },
      seal: { packageId: SUI.packageId, policyObjectId, commitment: "0x" + commitment.toString("hex") },
      status: "FUNDED",
      createdAt: new Date().toISOString(),
      tx: { register: reg.hash, gasUsed: reg.gasUsed },
      milestones: Array.from({ length: Number(body.milestoneCount ?? 2) }, (_, i) => ({ id: i, state: "LOCKED", evidenceHash: null, blobId: null, blobObjectId: null, endEpoch: null, evidenceExpiresAt: null })),
    };
    putAgreement(agreementId, agreement);
    return { ...agreement, seal: { ...agreement.seal, commitment: agreement.seal.commitment } };
  },

  async openMilestone({ id, m }) {
    const a = getAgreement(id);
    const ms = a.milestones[Number(m)];
    if (!ms) throw Object.assign(new Error("milestone not found"), { status: 404 });
    const tx = await arc.openMilestone(keys.contractor, a.agreementId, Number(m));
    ms.state = "OPEN";
    ms.openTx = tx.hash;
    putAgreement(id, a);
    return { agreementId: id, milestone: ms, tx: tx.hash, gasUsed: tx.gasUsed };
  },

  async submitEvidence({ id, m }, body) {
    const a = getAgreement(id);
    const ms = a.milestones[Number(m)];
    if (ms.state !== "OPEN") throw Object.assign(new Error(`milestone is ${ms.state}`), { status: 409 });
    const manifest = body.manifest ?? buildManifest({ agreementId: a.agreementId, milestoneId: Number(m), submittedBy: a.contractor, deliverables: body.deliverables ?? [] });
    const bytes = manifestBytes(manifest);
    const evidenceHash = evidenceHashOf(manifest);

    const ciphertext = await seal.encrypt({ packageId: a.seal.packageId, id: a.seal.commitment, data: bytes });
    const written = await walrus.write(ciphertext, { epochs: a.termEpochs });

    const epochMs = (written.endEpoch - written.registeredEpoch) * LIMITS.epochSeconds * 1000;
    const evidenceExpiresAt = BigInt(Math.floor(Date.now() + epochMs));
    const minExpiry = BigInt(a.agreementEnd) + BigInt(LIMITS.disputeTailSeconds);
    if (evidenceExpiresAt < minExpiry) throw Object.assign(new Error("evidence retention is shorter than agreement end + dispute tail; raise termEpochs"), { status: 400 });

    const tx = await arc.submitMilestone(keys.contractor, a.agreementId, Number(m), evidenceHash, evidenceExpiresAt);
    Object.assign(ms, {
      state: "SUBMITTED",
      evidenceHash,
      blobId: written.blobId,
      blobObjectId: written.blobObjectId,
      registeredEpoch: written.registeredEpoch,
      endEpoch: written.endEpoch,
      evidenceExpiresAt: Number(evidenceExpiresAt),
      ciphertextBytes: ciphertext.length,
      plaintextBytes: bytes.length,
      submitTx: tx.hash,
    });
    putAgreement(id, a);
    return { agreementId: id, milestone: ms, walrus: written, ciphertextBytes: ciphertext.length, plaintextBytes: bytes.length, evidenceHash, tx: { hash: tx.hash, gasUsed: tx.gasUsed } };
  },

  async simulateVerification({ id, m }) {
    const a = getAgreement(id);
    return runVerification({ agreement: a, milestoneId: Number(m), arc, seal, walrus, verifier: { privateKey: keys.verifier, suiAddress: suiKeypair.toSuiAddress() }, suiKeypair, submit: false });
  },

  async verifyMilestone({ id, m }) {
    const a = getAgreement(id);
    const result = await runVerification({ agreement: a, milestoneId: Number(m), arc, seal, walrus, verifier: { privateKey: keys.verifier, suiAddress: suiKeypair.toSuiAddress() }, suiKeypair });
    const ms = a.milestones[Number(m)];
    ms.state = result.approved ? "PAID" : "REJECTED";
    ms.attestation = result.attestation;
    putAgreement(id, a);
    return result;
  },

  async withdraw({ id }) {
    const a = getAgreement(id);
    const tx = await arc.withdraw(keys.contractor);
    return { agreementId: id, tx: tx.hash, gasUsed: tx.gasUsed };
  },
};

if (!existsSync("data/keys.json")) writeFileSync("data/keys.json", JSON.stringify(keys));
subscriber.start();
const { server } = createApi({ handlers, subscriber });
server.listen(PORT, () => console.log(JSON.stringify({ listening: PORT, registry: arc.contract, walrusWriter: walrus.address })));
