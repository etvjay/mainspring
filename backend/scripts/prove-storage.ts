/**
 * Prove the storage leg against the network it is configured for — mainnet by default.
 *
 * This is the shipping writer and the shipping pack builder, with no API in front of them: it writes the
 * three document-pack artifacts plus the sealed evidence ciphertext through `WalrusStore`, then reads
 * every blob back from the configured aggregator and checks the bytes are identical. A blob id is only
 * printed once the aggregator has served it back, so a line here is a write that can be re-read.
 *
 *   pnpm --filter @mainspring/backend storage:prove
 *
 * It spends WAL (and SUI for gas) on the configured storage network. Sealing is the testnet leg: the
 * ciphertext is produced by `SealRegistry` (testnet), its bytes are stored on the storage network.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { keccak256, toHex } from "viem";
import { config, fromRoot } from "../src/config.ts";
import { buildManifest, manifestBytes } from "../src/evidence/manifest.ts";
import { PACK_ARTIFACTS, buildDocumentPack, packDocuments } from "../src/evidence/pack.ts";
import { SealRegistry } from "../src/seal/principal.ts";
import { assertRegularSecretFile } from "../src/startup/secret-files.ts";
import { WalrusStore } from "../src/walrus/uploader.ts";

const keyFile = config.storage.keyFile
  ? fromRoot(config.storage.keyFile)
  : fromRoot(process.env.SUI_KEY_FILE ?? `${config.dataDir}/sui.key`);
assertRegularSecretFile(keyFile, { envVar: "STORAGE_KEY_FILE / SUI_KEY_FILE", purpose: "storage writer key" });
const keypair = Ed25519Keypair.fromSecretKey(readFileSync(keyFile, "utf8").trim());

const storage = new WalrusStore(keypair, {
  network: config.storage.network,
  suiRpc: config.storage.rpc,
  aggregator: config.storage.aggregator,
  relay: config.storage.relay,
  timeoutMs: config.storage.writeTimeoutMs,
});

// The proof seals before it stores, so a deployment without a Seal package cannot run it.
const sealPackageId = config.sui.packageId;
if (!sealPackageId) {
  throw new Error(`Seal is not available on ${config.sui.network}: ${config.sui.unavailableReason}`);
}

const agreementId = keccak256(toHex("mainspring/storage-prove/1"));
const clause =
  "The contractor delivers a signed prototype by the deadline; the payer releases the escrowed amount on acceptance.";
const evidence = "A signed prototype is attached, with the build log and the delivery receipt.";
const policy = { version: 1, stages: [{ index: 0 }], releaseOnApproval: true, policyHash: keccak256(toHex(clause)) };

const pack = buildDocumentPack({ agreementId, clause, policy, evidence });
const documents = packDocuments({ clause, policy, evidence });

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const results: Array<Record<string, unknown>> = [];
for (const name of PACK_ARTIFACTS) {
  const document = documents[name];
  const written = await storage.write(document.bytes, { epochs: 2, attempts: 3, backoffMs: 5_000 });
  const back = await storage.readHttp(written.blobId);
  results.push({
    artifact: name,
    contentType: document.contentType,
    bytes: document.bytes.length,
    hash: pack.artifacts[name].hash,
    blobId: written.blobId,
    blobObjectId: written.blobObjectId,
    registeredEpoch: written.registeredEpoch,
    endEpoch: written.endEpoch,
    via: written.via,
    storage: written.storage,
    readUrl: written.readUrl,
    readBack: { bytes: back.length, sha256Matches: sha256(back) === sha256(document.bytes) },
  });
}

// The evidence ciphertext path: seal on testnet, store the bytes on the storage network, read them back.
const manifest = buildManifest({
  agreementId,
  milestoneId: 0,
  submittedBy: storage.address,
  deliverables: [evidence],
  metrics: {},
});
const plaintext = manifestBytes(manifest);
const seal = new SealRegistry();
const ciphertext = await seal.encrypt({
  packageId: sealPackageId,
  identity: agreementId,
  data: plaintext,
});
const sealed = await storage.write(ciphertext, { epochs: 2, attempts: 3, backoffMs: 5_000 });
const sealedBack = await storage.readHttp(sealed.blobId);

console.log(
  JSON.stringify(
    {
      storage: {
        network: storage.network,
        label: storage.storage,
        aggregator: storage.aggregator,
        relay: storage.relay || null,
        writer: storage.address,
      },
      seal: { network: seal.network, packageId: config.sui.packageId, rpc: config.sui.rpc },
      agreementId,
      packHash: pack.packHash,
      artifacts: results,
      evidenceCiphertext: {
        plaintextBytes: plaintext.length,
        ciphertextBytes: ciphertext.length,
        blobId: sealed.blobId,
        blobObjectId: sealed.blobObjectId,
        endEpoch: sealed.endEpoch,
        storage: sealed.storage,
        readUrl: sealed.readUrl,
        readBack: {
          bytes: sealedBack.length,
          sha256Matches: sha256(sealedBack) === sha256(ciphertext),
        },
        decrypted: null,
        decryptedReason:
          "not attempted: seal_approve needs the agreement's Seal policy object, created by a draft on Sui testnet, and this writer holds 0.0049 testnet SUI against the 0.0072 the gas guard accepts",
      },
    },
    null,
    2,
  ),
);
