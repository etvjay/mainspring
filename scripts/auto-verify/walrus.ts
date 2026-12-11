/**
 * Writing evidence to Walrus from CI.
 *
 * Two backends, and the difference matters:
 *  - `publisher`: an HTTP PUT to a Walrus publisher. No WAL needed, but the publisher owns the Blob
 *    object, so retention cannot be extended or the blob deleted by us.
 *  - `sdk`: `WalrusStore` with the Sui key in `MAINSPRING_SUI_WRITER_KEY`, which costs WAL and makes
 *    the Blob object ours. This is the production shape; CI uses it when the writer holds WAL.
 */
import type { WalrusStore } from "../../backend/src/walrus/uploader.ts";

export interface WalrusWrite {
  blobId: string;
  registeredEpoch: number;
  endEpoch: number;
}

export interface EvidenceWriter {
  readonly kind: "publisher" | "sdk";
  put(bytes: Uint8Array, epochs: number): Promise<WalrusWrite>;
}

export class PublisherWriter implements EvidenceWriter {
  readonly kind = "publisher" as const;
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async put(bytes: Uint8Array, epochs: number): Promise<WalrusWrite> {
    const res = await fetch(`${this.baseUrl}/v1/blobs?epochs=${epochs}`, { method: "PUT", body: bytes });
    const text = await res.text();
    if (!res.ok) throw new Error(`walrus publisher ${res.status}: ${text.slice(0, 300)}`);
    const body = JSON.parse(text) as {
      newlyCreated?: {
        blobObject?: {
          blobId?: string;
          registeredEpoch?: number;
          storage?: { startEpoch?: number; endEpoch?: number };
        };
      };
      alreadyCertified?: { blobId?: string; event?: { epoch?: number } };
    };
    const created = body.newlyCreated?.blobObject;
    if (created?.blobId) {
      return {
        blobId: created.blobId,
        registeredEpoch: Number(created.registeredEpoch ?? created.storage?.startEpoch ?? 0),
        endEpoch: Number(created.storage?.endEpoch ?? 0),
      };
    }
    const certified = body.alreadyCertified;
    if (certified?.blobId) {
      // Re-uploading identical bytes is a no-op at the publisher; the stored lifetime is unchanged.
      throw new Error(
        `walrus publisher already holds ${certified.blobId} from epoch ${certified.event?.epoch ?? "?"}; the workflow cannot read its expiry, so it refuses to guess one`,
      );
    }
    throw new Error(`walrus publisher returned an unrecognised body: ${text.slice(0, 300)}`);
  }
}

/** SDK backend: the Sui key owns the Blob object, so retention is ours to extend or delete. */
export class SdkWriter implements EvidenceWriter {
  readonly kind = "sdk" as const;
  private readonly store: WalrusStore;

  constructor(store: WalrusStore) {
    this.store = store;
  }

  async put(bytes: Uint8Array, epochs: number): Promise<WalrusWrite> {
    const written = await this.store.write(bytes, { epochs, deletable: true });
    return { blobId: written.blobId, registeredEpoch: written.registeredEpoch, endEpoch: written.endEpoch };
  }
}

/** The aggregator serves a blob only once it is certified; evaluation must not race that. */
export async function waitForBlob(
  aggregator: string,
  blobId: string,
  options: { timeoutMs?: number; intervalMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<number> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const intervalMs = options.intervalMs ?? 3_000;
  const started = Date.now();
  const url = `${aggregator.replace(/\/$/, "")}/v1/blobs/${blobId}`;
  let last = "";
  while (Date.now() - started < timeoutMs) {
    const res = await fetchImpl(url);
    if (res.ok) return Date.now() - started;
    last = `${res.status}`;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`blob ${blobId} was not served by ${aggregator} within ${timeoutMs}ms (last status ${last})`);
}
