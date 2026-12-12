/**
 * Walrus writes with our own Sui keypair through the upload relay.
 * Direct-to-storage-node uploads fail intermittently on testnet; the relay has been reliable.
 * We own the Blob object, so retention is ours to extend or delete.
 *
 * The timeout that governs a write is the upload relay client's, not the storage node client's:
 * `@mysten/walrus@2.0.5` hardcodes 30s for the relay (`dist/upload-relay/client.mjs`, `timeout ?? 3e4`)
 * and passes the whole `uploadRelay` config object to that client's constructor, so `uploadRelay.timeout`
 * is the knob. A 30s abort there surfaces as the bare DOMException "The operation was aborted due to
 * timeout" — the relay client only relabels `AbortError`, and `AbortSignal.timeout` rejects with
 * `TimeoutError`.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { walrus } from "@mysten/walrus";
import type { WriteBlobStep, WriteBlobStepRegistered } from "@mysten/walrus";
import { config } from "../config.ts";

export interface WalrusWrite {
  blobId: string;
  blobObjectId: string;
  registeredEpoch: number;
  certifiedEpoch: number;
  endEpoch: number;
  encodedSize: number;
  deletable: boolean;
  /** Which path produced the blob. `publisher` means a public publisher signed the registration. */
  via?: "relay" | "publisher";
}

export interface WalrusWriteOptions {
  epochs?: number;
  deletable?: boolean;
  /** Defaults to `WALRUS_WRITE_ATTEMPTS`. */
  attempts?: number;
  /** Defaults to `WALRUS_WRITE_BACKOFF_MS`, doubled on each retry. */
  backoffMs?: number;
}

/** The part of `WriteBlobFlow` this module drives, so a test can stand in for the SDK. */
export interface WalrusWriteFlow {
  run(options: { signer: Ed25519Keypair; epochs: number; deletable: boolean }): AsyncIterable<WriteBlobStep>;
  getBlob(): Promise<{ blobId: string; blobObject: unknown }>;
}

export interface WalrusStoreOptions {
  /** Overridable so a test can drive the retry against a fake flow. */
  openFlow?: (blob: Uint8Array, resume?: WriteBlobStepRegistered) => WalrusWriteFlow;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Report what a write returned, including the fields the registry and the console read. */
function asWrite(result: { blobId: string; blobObject: unknown }, via: "relay" | "publisher"): WalrusWrite {
  const object = result.blobObject as {
    id: string;
    registeredEpoch?: number;
    certifiedEpoch?: number;
    deletable?: boolean;
    storage?: { start_epoch?: number; end_epoch?: number; storage_size?: string | number };
  };
  return {
    blobId: result.blobId,
    blobObjectId: object.id,
    registeredEpoch: Number(object.registeredEpoch ?? object.storage?.start_epoch ?? 0),
    certifiedEpoch: Number(object.certifiedEpoch ?? object.storage?.start_epoch ?? 0),
    endEpoch: Number(object.storage?.end_epoch ?? 0),
    encodedSize: Number(object.storage?.storage_size ?? 0),
    deletable: Boolean(object.deletable ?? true),
    via,
  };
}

export class WalrusStore {
  readonly address: string;
  // biome-ignore lint/suspicious/noExplicitAny: the SDK extension type is not exported
  private readonly sui: any;
  private readonly keypair: Ed25519Keypair;
  private readonly openFlow: (blob: Uint8Array, resume?: WriteBlobStepRegistered) => WalrusWriteFlow;

  constructor(keypair: Ed25519Keypair, options: WalrusStoreOptions = {}) {
    this.keypair = keypair;
    this.address = keypair.toSuiAddress();
    this.sui = new SuiGrpcClient({ network: "testnet", baseUrl: config.sui.rpc }).$extend(
      walrus({
        network: "testnet",
        uploadRelay: {
          host: config.walrus.relay,
          sendTip: { max: 100_000_000 },
          timeout: config.walrus.writeTimeoutMs,
        },
        storageNodeClientOptions: { timeout: config.walrus.writeTimeoutMs },
      } as never),
    );
    this.openFlow =
      options.openFlow ?? ((blob, resume) => this.sui.walrus.writeBlobFlow({ blob, resume }) as WalrusWriteFlow);
  }

  /**
   * Register, upload through the relay, certify. A failed attempt after registration resumes from the
   * registered blob, so a timed-out upload costs a retry but never a second registration transaction.
   */
  async write(bytes: Uint8Array, opts: WalrusWriteOptions = {}): Promise<WalrusWrite> {
    const epochs = opts.epochs ?? config.walrus.epochs;
    const deletable = opts.deletable ?? true;
    const attempts = Math.max(1, opts.attempts ?? config.walrus.writeAttempts);
    const progress: { resume?: WriteBlobStepRegistered } = {};
    let delay = opts.backoffMs ?? config.walrus.writeBackoffMs;
    let lastError = "write never attempted";

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await this.writeThroughRelay(bytes, { epochs, deletable }, progress);
      } catch (error) {
        lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        if (attempt < attempts) {
          console.warn(
            `walrus write attempt ${attempt}/${attempts} failed (${lastError}); retrying in ${delay}ms${
              progress.resume ? ` from registered blob ${progress.resume.blobId}` : ""
            }`,
          );
          await sleep(delay);
          delay *= 2;
        }
      }
    }

    if (config.walrus.publisherFallback) return this.writeThroughPublisher(bytes, { epochs, deletable }, lastError);
    throw new Error(`walrus write failed after ${attempts} attempt(s): ${lastError}`);
  }

  private async writeThroughRelay(
    bytes: Uint8Array,
    opts: { epochs: number; deletable: boolean },
    progress: { resume?: WriteBlobStepRegistered },
  ): Promise<WalrusWrite> {
    // Resuming needs the nonce the registration was made under, or the recomputed blobId differs and the
    // SDK refuses the resume. Without it a fresh registration is the only correct move.
    const flow = this.openFlow(bytes, progress.resume?.nonce ? progress.resume : undefined);
    for await (const step of flow.run({ signer: this.keypair, epochs: opts.epochs, deletable: opts.deletable })) {
      if (step.step === "registered") progress.resume = step;
    }
    return asWrite(await flow.getBlob(), "relay");
  }

  /**
   * The opt-in fallback: a public publisher stores the blob and sends the Blob object to our writer.
   * It is a testnet service with no mainnet equivalent, so it is off unless `WALRUS_FALLBACK_PUBLISHER`
   * says otherwise, and it is reported as `via: "publisher"` rather than passed off as an owned write.
   */
  private async writeThroughPublisher(
    bytes: Uint8Array,
    opts: { epochs: number; deletable: boolean },
    relayError: string,
  ): Promise<WalrusWrite> {
    const base = config.walrus.publisher.replace(/\/$/, "");
    const query = new URLSearchParams({
      epochs: String(opts.epochs),
      deletable: String(opts.deletable),
      send_object_to: this.address,
    });
    const res = await fetch(`${base}/v1/blobs?${query.toString()}`, {
      method: "PUT",
      body: bytes,
      signal: AbortSignal.timeout(config.walrus.writeTimeoutMs),
    });
    const text = await res.text();
    if (!res.ok)
      throw new Error(`walrus write failed: relay (${relayError}); publisher ${res.status}: ${text.slice(0, 300)}`);

    const body = JSON.parse(text) as {
      newlyCreated?: {
        blobObject?: {
          id?: string;
          blobId?: string;
          registeredEpoch?: number;
          certifiedEpoch?: number;
          deletable?: boolean;
          storage?: { startEpoch?: number; endEpoch?: number; storageSize?: number | string };
        };
      };
      alreadyCertified?: { blobId?: string; endEpoch?: number };
    };
    const created = body.newlyCreated?.blobObject;
    if (!created?.blobId) {
      // Already certified means the publisher holds this content from an earlier upload; its expiry is
      // whatever that upload bought, which this call cannot read, so it is not reported as a fresh write.
      const held = body.alreadyCertified?.blobId;
      throw new Error(
        held
          ? `walrus write failed: relay (${relayError}); publisher already holds ${held} from an earlier upload`
          : `walrus write failed: relay (${relayError}); publisher returned an unrecognised body: ${text.slice(0, 300)}`,
      );
    }
    console.warn(`walrus write fell back to the public publisher after the relay failed (${relayError})`);
    return {
      blobId: created.blobId,
      blobObjectId: created.id ?? "",
      registeredEpoch: Number(created.registeredEpoch ?? created.storage?.startEpoch ?? 0),
      certifiedEpoch: Number(created.certifiedEpoch ?? created.storage?.startEpoch ?? 0),
      endEpoch: Number(created.storage?.endEpoch ?? 0),
      encodedSize: Number(created.storage?.storageSize ?? 0),
      deletable: Boolean(created.deletable ?? opts.deletable),
      via: "publisher",
    };
  }

  async readHttp(blobId: string): Promise<Uint8Array> {
    const res = await fetch(`${config.walrus.aggregator}/v1/blobs/${blobId}`);
    if (!res.ok) throw new Error(`aggregator ${res.status} for ${blobId}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async read(blobId: string): Promise<Uint8Array> {
    const out = await this.sui.walrus.readBlob({ blobId });
    return out instanceof Uint8Array ? out : new Uint8Array(await out.arrayBuffer());
  }
}
