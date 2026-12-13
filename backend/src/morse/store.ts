/**
 * Content on Walrus through Morse.
 *
 * Walrus stores bytes; Morse stores *content*. A receipt published through Morse is an entry in a
 * configured publication's collection, so the audit trail is addressable as content — `entryId`, a
 * revision, a Walrus blob — and not only as a bare blob id. The same path publishes an agreement's
 * sealed evidence: the ciphertext is opaque bytes, so it becomes an entry with a binary content type in
 * the evidence collection. Morse's own encryption is not used — the blob is already Seal-encrypted under
 * the agreement's policy, and wrapping it again would make the verifier's decryption path wrong.
 *
 * `addEntryFromBytes` runs register → upload → (certify + add_entry) in two Sui transactions. The receipt
 * retry policy lives in `receipt-writeback.ts`, not here: a call from there passes `attempts: 1` so a
 * stalled upload is retried once per receipt pass, never multiplied by this module's own budget.
 */
import {
  DefaultWalrusWriteAdapter,
  KeypairAdapter,
  type Network,
  addEntryFromBytes,
  morseConfig,
} from "@arcadiasystems/morse-sdk";
import type { Receipt } from "@mainspring/shared";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { WalrusClient } from "@mysten/walrus";
import { config } from "../config.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What an upload asks Morse to store: arbitrary bytes under a name, in one collection. */
export interface MorseEntryRequest {
  name: string;
  bytes: Uint8Array;
  contentType: string;
  collection: string;
  epochs: number;
  deletable: boolean;
}

/** What Morse reports back for one entry, reduced to the fields the writeback records. */
export interface MorseEntryResult {
  entryId: number;
  revisionId: number;
  blobId: string;
  blobObjectId: string;
  /** Digest of the combined certify + add_entry transaction. */
  digest: string;
}

/**
 * The single Morse call this module makes, behind an interface so a test can stand in for the SDK
 * without a network, a wallet, or a live publication.
 */
export interface MorseEntryWriter {
  addEntry(request: MorseEntryRequest): Promise<MorseEntryResult>;
}

/** The storage window of a Walrus blob, read back from chain. The registry's expiry needs both. */
export interface BlobStorage {
  registeredEpoch: number;
  endEpoch: number;
}

export interface MorseWrite extends MorseEntryResult {
  via: "morse";
  network: string;
  publicationId: string;
  collection: string;
  /** `morse-<network>`: content published into a publication, not a bare blob. */
  storage: string;
  /** The aggregator URL that serves the entry's blob. */
  readUrl: string;
}

export interface MorseWriteOptions {
  /** Walrus epochs the entry blob is stored for. */
  epochs?: number;
  /** Uploads per write. `receipt-writeback` passes 1 so its own loop is the only retry policy. */
  attempts?: number;
  backoffMs?: number;
}

export interface MorseStoreOptions {
  network?: string;
  publicationId?: string;
  publisherCapId?: string;
  collection?: string;
  evidenceCollection?: string;
  rpcUrl?: string;
  relay?: string;
  /** Where a reader fetches the entry's blob back from. Defaults to `WALRUS_AGGREGATOR`. */
  aggregator?: string;
  relayTipMaxMist?: number;
  timeoutMs?: number;
  /** Test seam: replace the real SDK writer with a fake. */
  entryWriter?: MorseEntryWriter;
  /** Test seam: replace the on-chain blob read with a fake. */
  readBlobStorage?: (blobObjectId: string) => Promise<BlobStorage>;
}

/**
 * Where one Morse store talks: the network, the Sui node, the Walrus relay and the aggregator a reader
 * fetches the entry back from.
 *
 * These travel together or not at all. A mainnet Morse publication read through a testnet node fails on
 * its first write with "Object 0x2134d52… not found" — the mainnet Walrus system object asked of a
 * testnet RPC — which names neither the network nor the setting that was wrong. So a pair whose network
 * and RPC host disagree is refused here, before any write, rather than reported as a storage outage.
 */
export interface MorseEndpoints {
  network: string;
  rpcUrl: string;
  relay: string;
  aggregator: string;
  timeoutMs: number;
}

export function morseEndpoints(options: MorseStoreOptions = {}): MorseEndpoints {
  const network = options.network ?? config.storage.network;
  const rpcUrl = options.rpcUrl ?? config.storage.rpc;
  const rpcOnMainnet = /mainnet/i.test(rpcUrl);
  if (network === "mainnet" && !rpcOnMainnet) {
    throw new Error(`morse: network "mainnet" cannot use the RPC ${rpcUrl}; set STORAGE_SUI_RPC to a mainnet node`);
  }
  if (network !== "mainnet" && rpcOnMainnet) {
    throw new Error(`morse: network "${network}" cannot use the mainnet RPC ${rpcUrl}`);
  }
  return {
    network,
    rpcUrl,
    relay: options.relay ?? config.storage.relay,
    aggregator: options.aggregator ?? config.storage.aggregator,
    timeoutMs: options.timeoutMs ?? config.storage.writeTimeoutMs,
  };
}

/** A receipt is publishable through Morse only when the service knows where to publish it. */
export function morseConfigured(
  options: Pick<MorseStoreOptions, "publicationId" | "publisherCapId" | "entryWriter"> = {},
): boolean {
  if (options.entryWriter) return true;
  return (
    Boolean(options.publicationId ?? config.morse.publicationId) &&
    Boolean(options.publisherCapId ?? config.morse.publisherCapId)
  );
}

export class MorseStore {
  readonly address: string;
  readonly network: string;
  readonly publicationId: string;
  readonly publisherCapId: string;
  readonly collection: string;
  readonly evidenceCollection: string;
  /** The network, node, relay and aggregator this store writes through. Read by `/health` and tests. */
  readonly endpoints: MorseEndpoints;
  private readonly keypair: Ed25519Keypair;
  private readonly relayTipMaxMist: number;
  private writer: MorseEntryWriter | null;
  private client: WalrusClient | null = null;
  private readonly readBlobStorage: ((blobObjectId: string) => Promise<BlobStorage>) | null;

  constructor(keypair: Ed25519Keypair, options: MorseStoreOptions = {}) {
    this.keypair = keypair;
    this.address = keypair.toSuiAddress();
    // Storage endpoints, not the Seal client's: a Morse publication lives on the storage network.
    this.endpoints = morseEndpoints(options);
    this.network = this.endpoints.network;
    this.publicationId = options.publicationId ?? config.morse.publicationId ?? "";
    this.publisherCapId = options.publisherCapId ?? config.morse.publisherCapId ?? "";
    this.collection = options.collection ?? config.morse.collection;
    this.evidenceCollection = options.evidenceCollection ?? config.morse.evidenceCollection;
    this.relayTipMaxMist = options.relayTipMaxMist ?? config.morse.relayTipMaxMist;
    this.writer = options.entryWriter ?? null;
    this.readBlobStorage = options.readBlobStorage ?? null;
  }

  /**
   * Publish an execution receipt as a Morse entry keyed by the Arc `eventId`. Bounded retries with
   * backoff, then a thrown error that names the reason — the caller records it and keeps indexing.
   */
  async write(receipt: Receipt, options: MorseWriteOptions = {}): Promise<MorseWrite> {
    // The stored content is the same receipt record the raw-Walrus path wrote, plus where it lives, so a
    // reader of the blob can tell the two paths apart without the index.
    const record = {
      type: "execution-receipt",
      via: "morse",
      network: this.network,
      publicationId: this.publicationId,
      collection: this.collection,
      receipt,
      appendedAt: new Date().toISOString(),
    };
    return this.publish(
      {
        name: receipt.eventId,
        bytes: new TextEncoder().encode(JSON.stringify(record)),
        contentType: "application/json",
        collection: this.collection,
      },
      options,
    );
  }

  /**
   * Publish an agreement's sealed evidence ciphertext as a Morse entry, keyed by `agreementId:stageId`.
   * The bytes are the Seal ciphertext exactly as produced — Morse is the Walrus write path here, not a
   * second encryption layer.
   */
  async publishEvidence(
    args: { agreementId: string; milestoneId: number; bytes: Uint8Array; epochs: number },
    options: Omit<MorseWriteOptions, "epochs"> = {},
  ): Promise<MorseWrite> {
    return this.publish(
      {
        name: `${args.agreementId}:${args.milestoneId}`,
        bytes: args.bytes,
        // Not JSON: the payload is opaque ciphertext. A binary MIME type keeps the revision honest.
        contentType: "application/octet-stream",
        collection: this.evidenceCollection,
        epochs: args.epochs,
      },
      options,
    );
  }

  /**
   * Publish one artifact of an agreement's document pack: the clause, the compiled policy, or the
   * evidence. Same collection as the evidence, so one reader path reaches all three.
   */
  async publishDocument(
    args: { agreementId: string; artifact: string; bytes: Uint8Array; contentType: string; epochs: number },
    options: Omit<MorseWriteOptions, "epochs"> = {},
  ): Promise<MorseWrite> {
    return this.publish(
      {
        name: `${args.agreementId}:${args.artifact}`,
        bytes: args.bytes,
        contentType: args.contentType,
        collection: this.evidenceCollection,
        epochs: args.epochs,
      },
      options,
    );
  }

  /** One bounded retry loop over `addEntryFromBytes`, for any collection. */
  async publish(
    request: {
      name: string;
      bytes: Uint8Array;
      contentType: string;
      collection: string;
      epochs?: number;
    },
    options: MorseWriteOptions = {},
  ): Promise<MorseWrite> {
    if (!this.publicationId || !this.publisherCapId) {
      throw new Error("morse is not configured: set MORSE_PUBLICATION_ID and MORSE_PUBLISHER_CAP_ID");
    }
    const writer = this.entryWriter();
    const attempts = Math.max(1, options.attempts ?? config.walrus.writeAttempts);
    let delay = options.backoffMs ?? config.walrus.writeBackoffMs;
    const epochs = request.epochs ?? options.epochs ?? 5;

    let lastError = "write never attempted";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const written = await writer.addEntry({
          name: request.name,
          bytes: request.bytes,
          contentType: request.contentType,
          collection: request.collection,
          epochs,
          deletable: true,
        });
        return {
          ...written,
          via: "morse",
          network: this.network,
          publicationId: this.publicationId,
          collection: request.collection,
          // Named after the path that actually ran: a Morse entry is content in a publication, not a
          // bare blob, so a reader is never told "walrus" about something Morse published.
          storage: `morse-${this.network}`,
          readUrl: `${this.endpoints.aggregator.replace(/\/+$/, "")}/v1/blobs/${written.blobId}`,
        };
      } catch (error) {
        lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        if (attempt < attempts) {
          console.warn(
            `morse entry attempt ${attempt}/${attempts} in "${request.collection}" failed (${lastError}); retrying in ${delay}ms`,
          );
          await sleep(delay);
          delay *= 2;
        }
      }
    }

    throw new Error(`morse entry failed after ${attempts} attempt(s): ${lastError}`);
  }

  /**
   * The Walrus blob's storage window, read back from chain. `addEntryFromBytes` reports the Blob object
   * id but not its epochs, and the registry's `evidenceExpiresAt` is computed from them — so this is a
   * required read, not a nicety.
   */
  async blobStorage(blobObjectId: string): Promise<BlobStorage> {
    const read =
      this.readBlobStorage ??
      (async (id: string) => {
        const blob = await this.walrusClient().getBlobObject(id);
        return { registeredEpoch: blob.registered_epoch, endEpoch: blob.storage.end_epoch };
      });
    const storage = await read(blobObjectId);
    if (!Number.isFinite(storage.registeredEpoch) || !Number.isFinite(storage.endEpoch)) {
      throw new Error(`blob ${blobObjectId} reported no storage epochs`);
    }
    return storage;
  }

  /** The real SDK writer, built on first use so a test never needs a network or a publication. */
  private entryWriter(): MorseEntryWriter {
    if (this.writer) return this.writer;
    const { adapter, morse, walrus } = this.adapterPair();
    this.writer = {
      addEntry: async (request) => {
        const result = await addEntryFromBytes(adapter, morse, {
          walrus,
          publicationId: this.publicationId as never,
          publisherCapId: this.publisherCapId as never,
          collectionName: request.collection,
          name: request.name,
          bytes: request.bytes,
          contentType: request.contentType,
          upload: { epochs: request.epochs, deletable: request.deletable },
        });
        return {
          entryId: result.entryId,
          revisionId: result.revisionId,
          blobId: result.blobId,
          blobObjectId: result.blobObjectId,
          digest: result.digest,
        };
      },
    };
    return this.writer;
  }

  private adapterPair(): {
    adapter: KeypairAdapter;
    morse: ReturnType<typeof morseConfig>;
    walrus: DefaultWalrusWriteAdapter;
  } {
    const network = this.endpoints.network as Network;
    const morse = morseConfig({ network, rpcUrl: this.endpoints.rpcUrl });
    // @mysten/sui's client names only testnet/mainnet, so a localnet node is labelled testnet and reached
    // by its URL. Every deployment here is testnet; mainnet needs a fresh, explicit go.
    const suiNetwork: "mainnet" | "testnet" = network === "mainnet" ? "mainnet" : "testnet";
    const sui = new SuiGrpcClient({ network: suiNetwork, baseUrl: morse.rpcUrl });
    const adapter = new KeypairAdapter(this.keypair, sui);
    this.client = new WalrusClient({
      network: suiNetwork,
      suiClient: sui,
      uploadRelay: {
        host: this.endpoints.relay,
        sendTip: { max: this.relayTipMaxMist },
        timeout: this.endpoints.timeoutMs,
      },
      storageNodeClientOptions: { timeout: this.endpoints.timeoutMs },
    });
    const walrus = new DefaultWalrusWriteAdapter({ client: this.client, signer: this.keypair });
    return { adapter, morse, walrus };
  }

  private walrusClient(): WalrusClient {
    if (!this.client) this.adapterPair();
    return this.client as WalrusClient;
  }
}
