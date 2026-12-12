import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARC_CHAIN, RETENTION } from "@mainspring/shared";

/** Walks up to the workspace root so `data/` means one place whether run from the root or a package. */
function repoRoot(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

export const root = repoRoot(dirname(fileURLToPath(import.meta.url)));

/** Resolves a path from configuration against the workspace root, never the caller's cwd. */
export function fromRoot(path: string): string {
  return isAbsolute(path) ? path : join(root, path);
}

/** A positive integer from the environment, or the default. `Number("")` is 0 and `Number("x")` is NaN. */
function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  /**
   * One token per authority. Mutations must present one as `x-api-token`; a party token can
   * register, evidence and withdraw but never attest, and only the verifier token can attest.
   * `API_TOKEN` is a development convenience that grants both. With none set the API signs on
   * behalf of any caller — acceptable on localhost, never behind a public URL.
   */
  apiTokens: {
    party: process.env.API_TOKEN_PARTY ?? null,
    verifier: process.env.API_TOKEN_VERIFIER ?? null,
    admin: process.env.API_TOKEN ?? null,
    /** Public by design: the hosted console ships this one so a stranger can run the demo flow. */
    demo: process.env.API_TOKEN_DEMO ?? null,
    demoAgreementId: process.env.DEMO_AGREEMENT_ID ?? null,
    demoRateLimit: Number(process.env.DEMO_RATE_LIMIT ?? 12),
    /** Public by design: drafting only, so a stranger can start the product path from the site. */
    public: process.env.API_TOKEN_PUBLIC ?? null,
    publicRateLimit: Number(process.env.PUBLIC_RATE_LIMIT ?? 6),
  },
  dataDir: process.env.DATA_DIR ? fromRoot(process.env.DATA_DIR) : join(root, "data"),
  databaseUrl: process.env.DATABASE_URL ?? null,
  arc: {
    rpc: ARC_CHAIN.rpc,
    chainId: ARC_CHAIN.id,
    usdc: ARC_CHAIN.usdc as `0x${string}`,
    /** Arc's mempool rejects anything under 20 Gwei; 30 Gwei keeps headroom. */
    maxFeePerGas: 30_000_000_000n,
  },
  sui: {
    network: "testnet",
    rpc: process.env.SUI_RPC ?? "https://fullnode.testnet.sui.io:443",
    packageId: process.env.SEAL_PACKAGE_ID ?? "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
  },
  walrus: {
    aggregator: process.env.WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space",
    relay: process.env.WALRUS_RELAY ?? "https://upload-relay.testnet.walrus.space",
    epochs: RETENTION.maxTermEpochs,
    /**
     * The upload relay's own default is 30s (`@mysten/walrus` upload-relay client), and it aborts a
     * write that has been accepted but not yet certified. `storageNodeClientOptions.timeout` looks like
     * the knob but only governs direct-to-storage-node requests, which the relay path never makes.
     */
    writeTimeoutMs: positiveInt(process.env.WALRUS_WRITE_TIMEOUT_MS, 240_000),
    /** Attempts per write. A retry after a timed-out upload resumes the registered blob: no second registration. */
    writeAttempts: positiveInt(process.env.WALRUS_WRITE_ATTEMPTS, 2),
    writeBackoffMs: positiveInt(process.env.WALRUS_WRITE_BACKOFF_MS, 2_000),
    /**
     * Off by default. When on and every relay attempt has failed, the blob goes to a public publisher
     * (testnet only) with `send_object_to` set to our writer, so a demo still publishes. The publisher
     * signs the registration and pays for it; the write is reported as `via: "publisher"`.
     */
    publisherFallback: /^(1|true|yes)$/i.test(process.env.WALRUS_FALLBACK_PUBLISHER ?? ""),
    publisher: process.env.WALRUS_PUBLISHER ?? "https://publisher.walrus-testnet.walrus.space",
  },
  /**
   * Morse is the CMS/storage kit the execution receipts are published through, so the audit trail is
   * content on Walrus "through Morse" (a publication → collection → entry), not a bare blob. The write
   * still goes to Walrus, so the relay budget and attempt count are the Walrus ones above.
   *
   * `enabled` needs a publication AND the publisher cap that grants write access to it; a half-config is
   * reported at boot rather than silently dropped. Off when both are unset, so the service keeps running
   * on the raw Walrus path with no Morse deployment.
   */
  morse: {
    network: process.env.MORSE_NETWORK ?? "testnet",
    publicationId: process.env.MORSE_PUBLICATION_ID ?? null,
    publisherCapId: process.env.MORSE_PUBLISHER_CAP_ID ?? null,
    collection: process.env.MORSE_COLLECTION ?? "receipts",
    evidenceCollection: process.env.MORSE_EVIDENCE_COLLECTION ?? "evidence",
    /** The tip cap for the upload relay, in MIST. The relay charges a small tip per upload. */
    relayTipMaxMist: positiveInt(process.env.MORSE_RELAY_TIP_MAX_MIST, 100_000_000),
    /**
     * Off by default. When a Morse write has exhausted its attempts and this is on, the receipt falls
     * back to the raw Walrus blob the service wrote before Morse existed. The writeback records which
     * path produced it, so a fallback is visible, never passed off as a Morse entry.
     */
    fallbackRawWalrus: /^(1|true|yes)$/i.test(process.env.MORSE_FALLBACK_RAW_WALRUS ?? ""),
  },
  limits: RETENTION,
  /**
   * Trust anchors for sourced clauses: producer id (`github:owner/repo`) → HMAC secret. A producer
   * with no entry here cannot satisfy a sourced clause, because an unverified event is not evidence.
   * Parsed from `POLICY_PRODUCER_SECRETS` as JSON; malformed JSON is an empty map, never a crash.
   */
  producerSecrets: ((): Record<string, string> => {
    const raw = process.env.POLICY_PRODUCER_SECRETS;
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(parsed)
          .filter(([, value]) => typeof value === "string")
          .map(([key, value]) => [key, value as string]),
      );
    } catch {
      return {};
    }
  })(),
} as const;

export type Config = typeof config;
