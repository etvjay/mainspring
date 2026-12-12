/**
 * Execution receipts as Morse entries.
 *
 * Walrus stores bytes; Morse stores *content*. A receipt published through Morse is an entry in a
 * configured publication's collection, so the audit trail is addressable as content — `entryId`, a
 * revision, a Walrus blob — and not only as a bare blob id. The Walrus write under it is Morse's own,
 * so the record carries the blob id too and a reader can fetch the bytes from the aggregator.
 *
 * `addEntryFromBytes` runs register → upload → (certify + add_entry) in two Sui transactions. The
 * receipt retry policy lives in `receipt-writeback.ts`, not here: a call from there passes `attempts: 1`
 * so a stalled upload is retried once per receipt pass, never multiplied by this module's own budget.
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
import { config } from "../config.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a receipt upload asks Morse to store. `name` is the Arc eventId, so the entry is keyed by it. */
export interface MorseEntryRequest {
  name: string;
  bytes: Uint8Array;
  contentType: string;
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

export interface MorseWrite extends MorseEntryResult {
  via: "morse";
  network: string;
  publicationId: string;
  collection: string;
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
  rpcUrl?: string;
  relay?: string;
  relayTipMaxMist?: number;
  timeoutMs?: number;
  /** Test seam: replace the real SDK writer with a fake. */
  entryWriter?: MorseEntryWriter;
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
  private readonly keypair: Ed25519Keypair;
  private readonly rpcUrl: string;
  private readonly relay: string;
  private readonly relayTipMaxMist: number;
  private readonly timeoutMs: number;
  private writer: MorseEntryWriter | null;

  constructor(keypair: Ed25519Keypair, options: MorseStoreOptions = {}) {
    this.keypair = keypair;
    this.address = keypair.toSuiAddress();
    this.network = options.network ?? config.morse.network;
    this.publicationId = options.publicationId ?? config.morse.publicationId ?? "";
    this.publisherCapId = options.publisherCapId ?? config.morse.publisherCapId ?? "";
    this.collection = options.collection ?? config.morse.collection;
    this.rpcUrl = options.rpcUrl ?? config.sui.rpc;
    this.relay = options.relay ?? config.walrus.relay;
    this.relayTipMaxMist = options.relayTipMaxMist ?? config.morse.relayTipMaxMist;
    this.timeoutMs = options.timeoutMs ?? config.walrus.writeTimeoutMs;
    this.writer = options.entryWriter ?? null;
  }

  /**
   * Publish one execution receipt as a Morse entry. Bounded retries with backoff, then a thrown error
   * that names the reason — the caller records it and keeps indexing.
   */
  async write(receipt: Receipt, options: MorseWriteOptions = {}): Promise<MorseWrite> {
    if (!this.publicationId || !this.publisherCapId) {
      throw new Error("morse is not configured: set MORSE_PUBLICATION_ID and MORSE_PUBLISHER_CAP_ID");
    }
    const writer = this.entryWriter();
    const attempts = Math.max(1, options.attempts ?? config.walrus.writeAttempts);
    let delay = options.backoffMs ?? config.walrus.writeBackoffMs;
    const epochs = options.epochs ?? 5;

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

    let lastError = "write never attempted";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const written = await writer.addEntry({
          name: receipt.eventId,
          bytes: new TextEncoder().encode(JSON.stringify(record)),
          contentType: "application/json",
          epochs,
          deletable: true,
        });
        return {
          ...written,
          via: "morse",
          network: this.network,
          publicationId: this.publicationId,
          collection: this.collection,
        };
      } catch (error) {
        lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        if (attempt < attempts) {
          console.warn(`morse entry attempt ${attempt}/${attempts} failed (${lastError}); retrying in ${delay}ms`);
          await sleep(delay);
          delay *= 2;
        }
      }
    }

    throw new Error(`morse entry failed after ${attempts} attempt(s): ${lastError}`);
  }

  /** The real SDK writer, built on first use so a test never needs a network or a publication. */
  private entryWriter(): MorseEntryWriter {
    if (this.writer) return this.writer;
    const network = this.network as Network;
    const morse = morseConfig({ network, rpcUrl: this.rpcUrl });
    // @mysten/sui's client names only testnet/mainnet, so a localnet node is labelled testnet and reached
    // by its URL. Every deployment here is testnet; mainnet needs a fresh, explicit go.
    const suiNetwork: "mainnet" | "testnet" = network === "mainnet" ? "mainnet" : "testnet";
    const sui = new SuiGrpcClient({ network: suiNetwork, baseUrl: morse.rpcUrl });
    const adapter = new KeypairAdapter(this.keypair, sui);
    const walrus = DefaultWalrusWriteAdapter.fromConfig(
      {
        network: suiNetwork,
        suiClient: sui,
        uploadRelay: {
          host: this.relay,
          sendTip: { max: this.relayTipMaxMist },
          timeout: this.timeoutMs,
        },
        storageNodeClientOptions: { timeout: this.timeoutMs },
      },
      this.keypair,
    );
    this.writer = {
      addEntry: async (request) => {
        const result = await addEntryFromBytes(adapter, morse, {
          walrus,
          publicationId: this.publicationId as never,
          publisherCapId: this.publisherCapId as never,
          collectionName: this.collection,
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
}
