/**
 * Walrus writes with our own Sui keypair through the upload relay.
 * Direct-to-storage-node uploads fail intermittently on testnet; the relay has been reliable.
 * We own the Blob object, so retention is ours to extend or delete.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { walrus } from "@mysten/walrus";
import { config } from "../config.ts";

export interface WalrusWrite {
  blobId: string;
  blobObjectId: string;
  registeredEpoch: number;
  certifiedEpoch: number;
  endEpoch: number;
  encodedSize: number;
  deletable: boolean;
}

export class WalrusStore {
  readonly address: string;
  // biome-ignore lint/suspicious/noExplicitAny: the SDK extension type is not exported
  private readonly sui: any;
  private readonly keypair: Ed25519Keypair;

  constructor(keypair: Ed25519Keypair) {
    this.keypair = keypair;
    this.address = keypair.toSuiAddress();
    this.sui = new SuiGrpcClient({ network: "testnet", baseUrl: config.sui.rpc }).$extend(
      walrus({
        network: "testnet",
        uploadRelay: { host: config.walrus.relay, sendTip: { max: 100_000_000 } },
        storageNodeClientOptions: { timeout: 60_000 },
      } as never),
    );
  }

  async write(bytes: Uint8Array, opts: { epochs?: number; deletable?: boolean } = {}): Promise<WalrusWrite> {
    const result = await this.sui.walrus.writeBlob({
      blob: bytes,
      deletable: opts.deletable ?? true,
      epochs: opts.epochs ?? config.walrus.epochs,
      signer: this.keypair,
    });
    const object = result.blobObject as {
      id: string;
      registeredEpoch?: number;
      certifiedEpoch?: number;
      deletable?: boolean;
      storage?: { start_epoch?: number; end_epoch?: number; storage_size?: string | number };
    };
    return {
      blobId: result.blobId as string,
      blobObjectId: object.id,
      registeredEpoch: Number(object.registeredEpoch ?? object.storage?.start_epoch ?? 0),
      certifiedEpoch: Number(object.certifiedEpoch ?? object.storage?.start_epoch ?? 0),
      endEpoch: Number(object.storage?.end_epoch ?? 0),
      encodedSize: Number(object.storage?.storage_size ?? 0),
      deletable: Boolean(object.deletable ?? true),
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
