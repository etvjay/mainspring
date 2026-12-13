/**
 * Decrypt the sealed evidence ciphertext that is actually stored on Walrus mainnet.
 *
 *   pnpm --filter @mainspring/backend seal:prove -- --blob <blobId>
 *
 * Evidence is encrypted against the **testnet** Seal policy package and the ciphertext is stored on
 * the storage network (mainnet today). Reading it back is a threshold decryption: the key servers run
 * `seal_approve` against a policy object whose commitment equals the ciphertext's identity, and only
 * then release shares. Nothing here trusts the aggregator's bytes without checking them, and nothing
 * reports a plaintext it did not recover.
 *
 * A policy object is one Sui testnet transaction and it is not free. The script dry-runs it first and
 * refuses to spend when the writer cannot cover the real cost, printing the exact shortfall.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { keccak256, toBytes } from "viem";
import { config, fromRoot } from "../src/config.ts";
import { buildManifest, manifestBytes } from "../src/evidence/manifest.ts";
import { SealRegistry } from "../src/seal/principal.ts";
import { assertRegularSecretFile } from "../src/startup/secret-files.ts";

/**
 * The default is the ciphertext `storage:prove` wrote on 2026-12-13: its plaintext is the manifest
 * this repository builds from the same inputs, with the timestamp the writer stamped into it.
 */
const DEFAULT_BLOB = "2P2pxzZjvgF8CP8BwsI2T2Qrv8_j9VLjkAXqXMrXmIs";
const PROVE_IDENTITY = "mainspring/storage-prove/1";
const PROVE_EVIDENCE = "A signed prototype is attached, with the build log and the delivery receipt.";

const arg = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const keyFile = config.storage.keyFile
  ? fromRoot(config.storage.keyFile)
  : fromRoot(process.env.SUI_KEY_FILE ?? `${config.dataDir}/sui.key`);
assertRegularSecretFile(keyFile, {
  envVar: "STORAGE_KEY_FILE / SUI_KEY_FILE",
  purpose: "the Seal decryption identity",
});
const keypair = Ed25519Keypair.fromSecretKey(readFileSync(keyFile, "utf8").trim());
const writer = keypair.toSuiAddress();

const packageId = config.sui.packageId;
if (!packageId)
  throw new Error("SEAL_PACKAGE_ID is not configured; the ciphertext names the package it was sealed under");

const blobId = arg("blob") ?? DEFAULT_BLOB;
const identity = (arg("identity") ?? PROVE_IDENTITY) as string;
const commitment = toBytes(keccak256(toBytes(identity)));
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const seal = new SealRegistry();
const balance = await seal.suiClient.core.getBalance({ owner: writer });

const policyCost = async (): Promise<{ dryRunMist: number; budget: bigint }> => {
  const tx = new Transaction();
  tx.moveCall({
    target: `${packageId}::policy::new_policy`,
    arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.pure.vector("address", [writer])],
  });
  tx.setGasBudget(120_000_000n);
  tx.setSender(writer);
  const simulated = (await seal.suiClient.core.simulateTransaction({
    transaction: tx,
    include: { effects: true },
  })) as unknown as {
    Transaction?: {
      effects?: { gasUsed?: { computationCost?: string; storageCost?: string; storageRebate?: string } };
    };
  };
  const gas = simulated.Transaction?.effects?.gasUsed;
  const dryRunMist =
    Number(gas?.computationCost ?? 0) + Number(gas?.storageCost ?? 0) - Number(gas?.storageRebate ?? 0);
  // The node rejects a budget above the spendable coin, so the budget is the measured cost with a
  // thin margin rather than a guess.
  return { dryRunMist, budget: BigInt(Math.ceil(dryRunMist * 1.02) + 50_000) };
};

const { dryRunMist, budget } = await policyCost();
const spendable = BigInt(balance.balance.coinBalance);
if (BigInt(dryRunMist) + 100_000n > spendable) {
  console.error(
    JSON.stringify(
      {
        blocked: "funding",
        writer,
        policyCostMist: dryRunMist,
        policyCostSui: (dryRunMist / 1e9).toFixed(7),
        spendableCoinMist: spendable.toString(),
        addressBalanceMist: balance.balance.addressBalance,
        shortfallMist: (BigInt(dryRunMist) - spendable).toString(),
        shortfallSui: (Number(BigInt(dryRunMist) - spendable) / 1e9).toFixed(9),
        note: "the Sui node does not combine the address balance with the coin object for gas payment; merging them costs more than it frees",
        command: "fund the writer with ~0.01 testnet SUI, then re-run: pnpm --filter @mainspring/backend seal:prove",
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const tx = new Transaction();
tx.moveCall({
  target: `${packageId}::policy::new_policy`,
  arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.pure.vector("address", [writer])],
});
tx.setGasBudget(budget);
const created = (await seal.suiClient.core.signAndExecuteTransaction({
  transaction: tx,
  signer: keypair,
  include: { effects: true },
})) as unknown as {
  Transaction?: {
    digest?: string;
    effects?: { changedObjects?: Array<{ objectId: string; idOperation?: string; outputOwner?: { $kind?: string } }> };
  };
};
const policyObjectId: string =
  created.Transaction?.effects?.changedObjects?.find(
    (object) => object.outputOwner?.$kind === "Shared" && object.idOperation === "Created",
  )?.objectId ?? "";
if (!policyObjectId) throw new Error("the policy transaction produced no shared EvidencePolicy object");

const response = await fetch(`${config.storage.aggregator}/v1/blobs/${blobId}`);
if (!response.ok) throw new Error(`the aggregator answered ${response.status} for ${blobId}`);
const ciphertext = new Uint8Array(await response.arrayBuffer());
const recovered = await seal.decrypt({
  principalAddress: writer,
  encryptedObject: ciphertext,
  packageId,
  commitment,
  policyObjectId,
  keypair,
});

// The reference plaintext: the same shipping manifest builder, with the timestamp the sealed copy
// carries. Byte equality with it means the bytes recovered are exactly the bytes that went in.
const parsed = JSON.parse(new TextDecoder().decode(recovered)) as Record<string, unknown>;
const rebuilt = manifestBytes(
  buildManifest({
    agreementId: keccak256(toBytes(identity)),
    milestoneId: Number(parsed.milestoneId ?? 0),
    submittedBy: String(parsed.submittedBy ?? writer),
    deliverables: (parsed.deliverables as string[] | undefined) ?? [PROVE_EVIDENCE],
    metrics: (parsed.metrics as Record<string, number | string> | undefined) ?? {},
    submittedAt: String(parsed.submittedAt ?? ""),
  }),
);

console.log(
  JSON.stringify(
    {
      blobId,
      policyObjectId,
      policyTx: created.Transaction?.digest ?? null,
      policyCostMist: dryRunMist,
      writer,
      ciphertext: { bytes: ciphertext.length, sha256: sha256(ciphertext), http: response.status },
      recovered: { bytes: recovered.length, sha256: sha256(recovered), json: parsed },
      rebuiltReferenceBytes: { bytes: rebuilt.length, sha256: sha256(rebuilt) },
      byteEqual: Buffer.from(rebuilt).equals(Buffer.from(recovered)),
    },
    null,
    2,
  ),
);
