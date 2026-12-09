// Walrus writes with our own Sui keypair through the upload relay (direct-to-node uploads
// fail intermittently on testnet). We own the Blob object, so retention is ours to extend.
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { walrus } from "@mysten/walrus";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { readFileSync } from "node:fs";
import { SUI, WALRUS } from "../config.mjs";

export function createWalrus({ keypair, suiClient } = {}) {
  const sui =
    suiClient ??
    new SuiGrpcClient({ network: SUI.network, baseUrl: SUI.rpc }).$extend(
      walrus({
        network: SUI.network,
        uploadRelay: { host: WALRUS.relay, sendTip: { max: 100_000_000 } },
        storageNodeClientOptions: { timeout: 60_000 },
      }),
    );
  const kp = keypair ?? Ed25519Keypair.fromSecretKey(readFileSync(process.env.SUI_KEY_FILE ?? "../seal-spike/.sui-key", "utf8").trim());

  return {
    sui,
    address: kp.toSuiAddress(),
    async write(bytes, { epochs = WALRUS.epochs, deletable = true } = {}) {
      const { blobId, blobObject } = await sui.walrus.writeBlob({ blob: bytes, deletable, epochs, signer: kp });
      return {
        blobId,
        blobObjectId: blobObject.id,
        registeredEpoch: Number(blobObject.registeredEpoch ?? blobObject.storage?.start_epoch),
        certifiedEpoch: Number(blobObject.certifiedEpoch ?? blobObject.storage?.start_epoch),
        endEpoch: Number(blobObject.storage?.end_epoch),
        encodedSize: Number(blobObject.storage?.storage_size),
        deletable: blobObject.deletable,
      };
    },
    async read(blobId) {
      const out = await sui.walrus.readBlob({ blobId });
      return out instanceof Uint8Array ? out : new Uint8Array(await out.arrayBuffer());
    },
    async readHttp(blobId) {
      const res = await fetch(`${WALRUS.aggregator}/v1/blobs/${blobId}`);
      if (!res.ok) throw new Error(`aggregator ${res.status} for ${blobId}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
