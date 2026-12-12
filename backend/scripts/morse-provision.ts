/**
 * Provision the Morse publication and collection the execution receipts are published into.
 *
 *   make morse-provision                       # uses DATA_DIR/sui.key
 *   SUI_KEY_FILE=../.sui-key make morse-provision
 *
 * Creates a publication (if the writer does not already own one with the configured slug), issues a
 * PublisherCap (if it does not already hold one for that publication), and creates the receipt
 * collection (if it is absent). Then prints the three ids the deploy needs, as env lines:
 *
 *   MORSE_PUBLICATION_ID=0x…
 *   MORSE_PUBLISHER_CAP_ID=0x…
 *   MORSE_COLLECTION=receipts
 *
 * It signs with the Sui writer key already on the box — no key is read from a flag, printed, or written
 * anywhere. Re-running it is safe: every step checks for what it would create first.
 *
 * Morse testnet only. Morse mainnet spends real SUI and WAL and is refused unless MORSE_ALLOW_MAINNET=1
 * is set explicitly for that run.
 */
import { readFileSync } from "node:fs";
import {
  KeypairAdapter,
  type Network,
  type Publication,
  type PublicationId,
  type PublisherCapId,
  RpcPublicationReader,
  StorageMode,
  createCollection,
  createPublication,
  issuePublisherCap,
  morseConfig,
} from "@arcadiasystems/morse-sdk";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { config, fromRoot } from "../src/config.ts";
import { assertRegularSecretFile } from "../src/startup/secret-files.ts";

const network = (process.env.MORSE_NETWORK ?? "testnet") as Network;
if (network === "mainnet" && !/^(1|true|yes)$/i.test(process.env.MORSE_ALLOW_MAINNET ?? "")) {
  console.error("refusing Morse mainnet: it spends real SUI and WAL. Set MORSE_ALLOW_MAINNET=1 to override.");
  process.exit(1);
}

const slug = process.env.MORSE_PUBLICATION_SLUG ?? "mainspring";
const name = process.env.MORSE_PUBLICATION_NAME ?? "Mainspring";
const collections = [process.env.MORSE_COLLECTION ?? "receipts", process.env.MORSE_EVIDENCE_COLLECTION ?? "evidence"];

const keyPath = process.env.SUI_KEY_FILE ? fromRoot(process.env.SUI_KEY_FILE) : `${config.dataDir}/sui.key`;
assertRegularSecretFile(keyPath, {
  envVar: "SUI_KEY_FILE",
  purpose: "Sui writer key that provisions the Morse publication",
});
const keypair = Ed25519Keypair.fromSecretKey(readFileSync(keyPath, "utf8").trim());

const morse = morseConfig({ network });
const sui = new SuiGrpcClient({ network, baseUrl: morse.rpcUrl });
const adapter = new KeypairAdapter(keypair, sui);
const reader = RpcPublicationReader.fromMorseConfig(morse, sui);
const holder = keypair.toSuiAddress();

/** The publication the writer already owns under the configured slug, or null. */
async function findOwnedPublication(): Promise<{ publication: Publication; ownerCapId: string } | null> {
  const page = await reader.listPublicationsOwnedBy(holder as never, { limit: 50 });
  for (const owned of page.results) {
    const publication = await reader.getPublication(owned.publicationId as PublicationId);
    if (publication.slug === slug) return { publication, ownerCapId: owned.ownerCapId as string };
  }
  return null;
}

const explicitId = process.env.MORSE_PUBLICATION_ID;
const existing = explicitId ? null : await findOwnedPublication();
const created = existing ? null : explicitId ? null : await createPublication(adapter, morse, { name, slug });

const publication = explicitId
  ? await reader.getPublication(explicitId as PublicationId)
  : ((existing?.publication ?? created) as Publication);
const publicationId = publication.id as string;
const ownerCapId = existing?.ownerCapId ?? (created?.ownerCapId as string | undefined) ?? null;

// The PublisherCap is what grants write access; without one an entry add aborts on chain.
let publisherCapId = (process.env.MORSE_PUBLISHER_CAP_ID ?? "") as PublisherCapId | "";
if (!publisherCapId) {
  const caps = await reader.listPublisherCapsOwnedBy(holder as never, { limit: 50 });
  publisherCapId =
    (caps.results.find((cap) => (cap.publicationId as string).toLowerCase() === publicationId.toLowerCase())?.id as
      | PublisherCapId
      | undefined) ?? "";
}
if (!publisherCapId) {
  if (!ownerCapId) {
    console.error(
      `no PublisherCap for publication ${publicationId} and no OwnerCap on this machine. Run this from the wallet that owns the publication, or set MORSE_PUBLISHER_CAP_ID.`,
    );
    process.exit(1);
  }
  const issued = await issuePublisherCap(adapter, morse, {
    publicationId: publicationId as never,
    ownerCapId: ownerCapId as never,
    holder: holder as never,
  });
  publisherCapId = issued.publisherCapId;
}

const fresh = await reader.getPublication(publicationId as PublicationId);
for (const name of collections) {
  if (fresh.collections.some((c) => c.name === name)) continue;
  await createCollection(adapter, morse, {
    publicationId: publicationId as never,
    publisherCapId: publisherCapId as never,
    name,
    storageMode: StorageMode.Blob,
  });
}

console.log(
  JSON.stringify(
    {
      network,
      writer: holder,
      publicationId,
      publisherCapId,
      collections,
      created: Boolean(created),
      stored: existing || explicitId ? "existing" : "created",
    },
    null,
    2,
  ),
);
console.log("\nAdd these to deploy/.env:\n");
console.log(`MORSE_NETWORK=${network}`);
console.log(`MORSE_PUBLICATION_ID=${publicationId}`);
console.log(`MORSE_PUBLISHER_CAP_ID=${publisherCapId}`);
console.log(`MORSE_COLLECTION=${collections[0]}`);
console.log(`MORSE_EVIDENCE_COLLECTION=${collections[1]}`);
