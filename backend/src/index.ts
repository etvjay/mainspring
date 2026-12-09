import { existsSync, readFileSync } from "node:fs";
import { ARC_CHAIN, type AgreementRecord, type MilestoneRecord, type Rule } from "@milestone/shared";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { http, createWalletClient, keccak256, parseUnits, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createApi } from "./api/server.ts";
import { ArcClient } from "./chain/arc.ts";
import { config, fromRoot } from "./config.ts";
import { Subscriber } from "./events/subscriber.ts";
import { buildManifest, evidenceHashOf, manifestBytes } from "./evidence/manifest.ts";
import { SealRegistry } from "./seal/principal.ts";
import { Store } from "./store/index.ts";
import { verifyMilestone } from "./verifier/engine.ts";
import { WalrusStore } from "./walrus/uploader.ts";

const store = new Store();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function loadKeys(): { client: `0x${string}`; contractor: `0x${string}`; verifier: `0x${string}`; suiKeyFile: string } {
  const fromEnv =
    process.env.CLIENT_PRIVATE_KEY && process.env.CONTRACTOR_PRIVATE_KEY && process.env.VERIFIER_PRIVATE_KEY;
  if (fromEnv) {
    return {
      client: process.env.CLIENT_PRIVATE_KEY as `0x${string}`,
      contractor: process.env.CONTRACTOR_PRIVATE_KEY as `0x${string}`,
      verifier: process.env.VERIFIER_PRIVATE_KEY as `0x${string}`,
      suiKeyFile: process.env.SUI_KEY_FILE ?? "data/sui.key",
    };
  }
  const file = `${config.dataDir}/keys.json`;
  if (!existsSync(file))
    fail(
      `missing ${file}: run "pnpm seed" first (or set CLIENT_PRIVATE_KEY/CONTRACTOR_PRIVATE_KEY/VERIFIER_PRIVATE_KEY)`,
    );
  return JSON.parse(readFileSync(file, "utf8")) as {
    client: `0x${string}`;
    contractor: `0x${string}`;
    verifier: `0x${string}`;
    suiKeyFile: string;
  };
}

function loadRegistry(): `0x${string}` {
  if (process.env.REGISTRY_ADDRESS) return process.env.REGISTRY_ADDRESS as `0x${string}`;
  const file = `${config.dataDir}/deployment.json`;
  if (!existsSync(file)) fail(`missing ${file}: run "pnpm deploy:arc" first (or set REGISTRY_ADDRESS)`);
  const deployment = JSON.parse(readFileSync(file, "utf8")) as { registry: `0x${string}` };
  return deployment.registry;
}

const keys = loadKeys();
const registry = loadRegistry();
const arc = new ArcClient(registry);
const seal = new SealRegistry();
const suiKeypair = Ed25519Keypair.fromSecretKey(readFileSync(fromRoot(keys.suiKeyFile), "utf8").trim());
const walrus = new WalrusStore(suiKeypair);
const subscriber = new Subscriber({ arc, walrus, store });

const clientAddress = privateKeyToAccount(keys.client).address;
const contractorAddress = privateKeyToAccount(keys.contractor).address;
const verifierAddress = privateKeyToAccount(keys.verifier).address;

async function createSealPolicy(commitment: Buffer, members: string[]): Promise<string> {
  const tx = new Transaction();
  tx.moveCall({
    target: `${config.sui.packageId}::policy::new_policy`,
    arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.pure.vector("address", members)],
  });
  tx.setGasBudget(80_000_000n);
  const result = (await seal.suiClient.core.signAndExecuteTransaction({
    transaction: tx,
    signer: suiKeypair,
    include: { effects: true, objectTypes: true },
  })) as unknown as {
    Transaction?: {
      effects?: {
        changedObjects?: Array<{ objectId: string; idOperation?: string; outputOwner?: { $kind?: string } }>;
      };
    };
  };
  const changed = result.Transaction?.effects?.changedObjects ?? [];
  const created = changed.find((c) => c.outputOwner?.$kind === "Shared" || c.idOperation === "Created");
  if (!created) throw new Error("could not determine EvidencePolicy object id");
  return created.objectId;
}

async function approveUsdc(amount: bigint): Promise<void> {
  const account = privateKeyToAccount(keys.client);
  const wallet = createWalletClient({
    account,
    chain: {
      id: ARC_CHAIN.id,
      name: ARC_CHAIN.name,
      nativeCurrency: ARC_CHAIN.nativeCurrency,
      rpcUrls: { default: { http: [config.arc.rpc] } },
    },
    transport: http(config.arc.rpc),
  });
  const hash = await wallet.writeContract({
    address: config.arc.usdc,
    abi: [
      {
        type: "function",
        name: "approve",
        stateMutability: "nonpayable",
        inputs: [
          { name: "spender", type: "address" },
          { name: "amount", type: "uint256" },
        ],
        outputs: [{ type: "bool" }],
      },
    ] as const,
    functionName: "approve",
    args: [registry, amount],
    gas: 120_000n,
    maxFeePerGas: config.arc.maxFeePerGas,
    maxPriorityFeePerGas: 0n,
  });
  const receipt = await arc.pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("USDC approve failed");
}

const api = {
  registry,
  listAgreements: () => ({ agreements: store.listAgreements() }),
  getAgreement: (id: string) => store.getAgreement(id),
  receipts: () => ({
    count: store.receipts().length,
    chainHead: store.receipts().at(-1)?.eventId ?? null,
    events: store.receipts(),
  }),
  getReceipt: (eventId: string) => {
    const found = store.receipts().find((r) => r.eventId === eventId);
    if (!found) throw Object.assign(new Error("receipt not found"), { status: 404 });
    return found;
  },

  async createAgreement(body: Record<string, unknown>) {
    const termEpochs = Number(body.termEpochs ?? config.limits.maxTermEpochs);
    if (!Number.isInteger(termEpochs) || termEpochs < 1 || termEpochs > config.limits.maxTermEpochs) {
      throw Object.assign(new Error(`termEpochs must be 1..${config.limits.maxTermEpochs}`), { status: 400 });
    }
    const milestoneCount = Number(body.milestoneCount ?? 2);
    const agreementEndDays = Number(body.agreementEndDays ?? 10);
    const agreementEnd = BigInt(Math.floor(Date.now() / 1000) + agreementEndDays * 86_400);
    const agreementId = keccak256(toHex(`${String(body.title ?? "agreement")}:${Date.now()}`));
    const policyVersion = 1;
    const commitment = Buffer.from(keccak256(toHex(`${agreementId}:policy:v${policyVersion}`)).slice(2), "hex");
    const policyObjectId = await createSealPolicy(commitment, [contractorAddress, verifierAddress]);
    const policyHash = keccak256(toHex(`${config.sui.packageId}:v${policyVersion}`));
    const amountPerMilestone = parseUnits(String(body.amountPerMilestone ?? "1"), 6);

    await approveUsdc(amountPerMilestone * BigInt(milestoneCount));
    const tx = await arc.registerAgreement(keys.client, {
      agreementId,
      contractor: contractorAddress,
      verifier: verifierAddress,
      policyHash,
      policyVersion,
      milestoneCount,
      amountPerMilestone,
      agreementEnd,
      termEpochs,
    });

    const milestone = (id: number): MilestoneRecord => ({
      id,
      state: "LOCKED",
      evidenceHash: null,
      blobId: null,
      blobObjectId: null,
      registeredEpoch: null,
      endEpoch: null,
      evidenceExpiresAt: null,
    });

    const agreement: AgreementRecord = {
      agreementId,
      title: String(body.title ?? "untitled"),
      client: clientAddress,
      contractor: contractorAddress,
      verifier: verifierAddress,
      milestoneCount,
      amountPerMilestone: amountPerMilestone.toString(),
      termEpochs,
      agreementEnd: Number(agreementEnd),
      policyHash,
      policyVersion,
      rule: (body.rule as Rule | undefined) ?? { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }] },
      seal: { packageId: config.sui.packageId, policyObjectId, commitment: `0x${commitment.toString("hex")}` },
      status: "FUNDED",
      createdAt: new Date().toISOString(),
      tx: { register: tx.hash, gasUsed: tx.gasUsed },
      milestones: Array.from({ length: milestoneCount }, (_, i) => milestone(i)),
    };
    return store.putAgreement(agreement);
  },

  async openMilestone({ id, m }: { id: string; m: string }) {
    const agreement = store.getAgreement(id);
    const milestone = agreement.milestones[Number(m)];
    if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
    const tx = await arc.openMilestone(keys.contractor, agreement.agreementId, Number(m));
    milestone.state = "OPEN";
    milestone.openTx = tx.hash;
    store.putAgreement(agreement);
    return { agreementId: id, milestone, tx: tx.hash, gasUsed: tx.gasUsed };
  },

  async submitEvidence({ id, m }: { id: string; m: string }, body: Record<string, unknown>) {
    const agreement = store.getAgreement(id);
    const milestoneId = Number(m);
    const milestone = agreement.milestones[milestoneId];
    if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
    if (milestone.state !== "OPEN") throw Object.assign(new Error(`milestone is ${milestone.state}`), { status: 409 });

    const manifest =
      (body.manifest as ReturnType<typeof buildManifest> | undefined) ??
      buildManifest({
        agreementId: agreement.agreementId,
        milestoneId,
        submittedBy: agreement.contractor,
        deliverables: (body.deliverables as string[] | undefined) ?? [],
        metrics: (body.metrics as Record<string, number | string> | undefined) ?? {},
      });
    const bytes = manifestBytes(manifest);
    const evidenceHash = evidenceHashOf(manifest);

    const ciphertext = await seal.encrypt({
      packageId: agreement.seal.packageId,
      identity: agreement.seal.commitment,
      data: bytes,
    });
    const written = await walrus.write(ciphertext, { epochs: agreement.termEpochs });

    const evidenceExpiresAt = BigInt(
      Date.now() + (written.endEpoch - written.registeredEpoch) * config.limits.epochSeconds * 1000,
    );
    const minExpiry = BigInt(agreement.agreementEnd) + BigInt(config.limits.disputeTailSeconds);
    if (evidenceExpiresAt < minExpiry) {
      throw Object.assign(new Error("evidence retention shorter than agreement end + dispute tail; raise termEpochs"), {
        status: 400,
      });
    }

    const tx = await arc.submitMilestone(
      keys.contractor,
      agreement.agreementId,
      milestoneId,
      evidenceHash,
      evidenceExpiresAt,
    );
    Object.assign(milestone, {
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
    store.putAgreement(agreement);
    return {
      agreementId: id,
      milestone,
      walrus: written,
      ciphertextBytes: ciphertext.length,
      plaintextBytes: bytes.length,
      evidenceHash,
      tx: { hash: tx.hash, gasUsed: tx.gasUsed },
    };
  },

  async simulateVerification({ id, m }: { id: string; m: string }) {
    const agreement = store.getAgreement(id);
    return verifyMilestone({
      agreement,
      milestoneId: Number(m),
      arc,
      seal,
      walrus,
      verifierKey: keys.verifier,
      suiAddress: suiKeypair.toSuiAddress(),
      suiKeypair,
      submit: false,
    });
  },

  async verifyMilestone({ id, m }: { id: string; m: string }) {
    const agreement = store.getAgreement(id);
    const result = await verifyMilestone({
      agreement,
      milestoneId: Number(m),
      arc,
      seal,
      walrus,
      verifierKey: keys.verifier,
      suiAddress: suiKeypair.toSuiAddress(),
      suiKeypair,
    });
    const milestone = agreement.milestones[Number(m)];
    if (milestone) {
      milestone.state = result.approved ? "PAID" : "REJECTED";
      milestone.attestation = result.attestation;
      store.putAgreement(agreement);
    }
    return result;
  },

  async withdraw({ id }: { id: string }) {
    const agreement = store.getAgreement(id);
    const tx = await arc.withdraw(keys.contractor);
    return { agreementId: agreement.agreementId, tx: tx.hash, gasUsed: tx.gasUsed };
  },
};

subscriber.start();
const { server } = createApi(api, subscriber, config.port);
server.listen(config.port, () => {
  console.log(
    JSON.stringify({ listening: config.port, registry, walrusWriter: walrus.address, chainId: ARC_CHAIN.id }),
  );
});
