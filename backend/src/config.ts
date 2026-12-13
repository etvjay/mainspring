import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NETWORKS,
  type NetworkName,
  type NetworkSelection,
  RETENTION,
  assertNetwork,
  parseNetwork,
} from "@mainspring/shared";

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

/** The two networks this service distinguishes. */
export type SuiNetwork = NetworkName;

/**
 * Parse a storage network. An unset value is the deployment's default: mainnet, because this service's
 * bytes already live there. When NETWORK is set the default follows it, so `NETWORK=testnet` pins every
 * leg to testnet unless STORAGE_NETWORK says otherwise.
 */
export function storageNetwork(raw: string | undefined, fallback: SuiNetwork = "mainnet"): SuiNetwork {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (value === "mainnet" || value === "testnet") return value;
  throw new Error(`STORAGE_NETWORK must be "mainnet" or "testnet" (got "${raw}")`);
}

/**
 * The default network every leg inherits. `NETWORK=mainnet` moves Arc, Seal (`SEAL_NETWORK`) and storage
 * (`STORAGE_NETWORK`) together unless a leg is explicitly overridden, and an unset value is testnet, so a
 * service never reaches a real chain because a variable was missing.
 */
const network = parseNetwork(process.env.NETWORK);
const arcNetwork = parseNetwork(process.env.ARC_NETWORK ?? network, "ARC_NETWORK");
const sealNetwork = parseNetwork(process.env.SEAL_NETWORK ?? network, "SEAL_NETWORK");
const storageNet = storageNetwork(process.env.STORAGE_NETWORK, process.env.NETWORK ? network : "mainnet");
const morseNet = parseNetwork(process.env.MORSE_NETWORK ?? storageNet, "MORSE_NETWORK");

const arcDef = NETWORKS[arcNetwork].arc;
const sealDef = NETWORKS[sealNetwork].seal;
const storageDef = NETWORKS[storageNet].storage;
const morseDef = NETWORKS[morseNet].morse;

/** A composed deployment forwards unset variables as empty strings, which are the same as unset. */
const envText = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
};

const arcRpc = envText("ARC_RPC") ?? arcDef.rpc;
const arcWs = envText("ARC_WS") ?? arcDef.ws;
const arcExplorer = envText("ARC_EXPLORER") ?? arcDef.explorer;
const arcUsdc = envText("ARC_USDC") ?? arcDef.usdc;
const suiRpc = envText("SUI_RPC") ?? sealDef.rpc;
/** A mainnet Seal package has no compiled default; null means the leg is not available there. */
const sealPackageId = envText("SEAL_PACKAGE_ID") ?? sealDef.packageId;
/** An operator-supplied key server set, for a network whose compiled list is empty (mainnet). */
const sealKeyServers = (process.env.SEAL_KEY_SERVERS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
const sealKeyServerIds = sealKeyServers.length > 0 ? sealKeyServers : sealDef.keyServerIds;
const sealAvailable = Boolean(sealPackageId) && sealKeyServerIds.length > 0;
const sealUnavailableReason = sealAvailable
  ? null
  : sealPackageId
    ? `a ${sealNetwork} Seal package is configured but no key server is`
    : sealDef.unavailableReason;
const storageRpc = envText("STORAGE_SUI_RPC") ?? storageDef.suiRpc;
const storageAggregator = envText("STORAGE_AGGREGATOR") ?? storageDef.aggregator;
/** Blank is meaningful here: no relay means direct-to-storage-node writes. */
const storageRelay = process.env.STORAGE_RELAY !== undefined ? process.env.STORAGE_RELAY.trim() : storageDef.relay;
const morsePublication = envText("MORSE_PUBLICATION_ID") ?? morseDef.publicationId;
/** A compiled deployment per network; REGISTRY_ADDRESS overrides it for a fresh deploy. */
const registryEnv = envText("REGISTRY_ADDRESS") ?? NETWORKS[arcNetwork].registry.address;

const storageOnMainnet = storageNet === "mainnet";

/**
 * The pairings that are allowed to differ are declared ones: storage on mainnet while Seal stays on
 * testnet is recorded here and reported by `/health`. A mainnet RPC with a testnet explorer, a mainnet
 * Seal package with a testnet key server, or a mainnet relay with a testnet SUI node is refused.
 */
const selection: NetworkSelection = {
  network,
  arc: {
    network: arcNetwork,
    chainId: arcDef.chainId,
    rpc: arcRpc,
    explorer: arcExplorer,
    usdc: arcUsdc,
    registry: registryEnv,
  },
  seal: {
    network: sealNetwork,
    packageId: sealPackageId,
    keyServerIds: sealKeyServerIds,
    rpc: suiRpc,
  },
  storage: {
    network: storageNet,
    suiRpc: storageRpc,
    aggregator: storageAggregator,
    relay: storageRelay,
  },
  morse: {
    network: morseNet,
    publicationId: morsePublication,
  },
};

/** Fails the boot with every mismatch at once, before any client is constructed. */
assertNetwork(selection);

/**
 * Mainnet asks for mainnet Seal by default. When the policy package and key server are not there, a
 * boot that quietly fell back would encrypt under a testnet identity while claiming to be mainnet, so
 * the operator has to say `SEAL_NETWORK=testnet` to declare that split.
 */
if (network === "mainnet" && sealNetwork === "mainnet" && !sealAvailable) {
  throw new Error(
    `NETWORK=mainnet but Seal is not available on mainnet: ${sealUnavailableReason}. Publish the policy package and configure a mainnet key server, or set SEAL_NETWORK=testnet to declare the split.`,
  );
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  /** The default network, and the per-leg networks the service actually runs on. */
  network,
  networks: {
    arc: arcNetwork,
    seal: sealNetwork,
    storage: storageNet,
    morse: morseNet,
  },
  /**
   * One token per authority. Mutations must present one as `x-api-token`; a party token can
   * register, evidence and withdraw but never attest, and only the verifier token can attest.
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
    network: arcNetwork,
    rpc: arcRpc,
    ws: arcWs,
    chainId: arcDef.chainId,
    explorer: arcExplorer,
    usdc: arcUsdc as `0x${string}`,
    /** Arc's mempool rejects anything under 20 Gwei; 30 Gwei keeps headroom. */
    maxFeePerGas: 30_000_000_000n,
  },
  /**
   * The Seal leg: threshold decryption runs `seal_approve` against the policy package on this Sui
   * network. It is its own selection because the package can stay on testnet while storage moves.
   */
  sui: {
    network: sealNetwork,
    rpc: suiRpc,
    packageId: sealPackageId,
    keyServerIds: sealKeyServerIds,
    available: sealAvailable,
    unavailableReason: sealUnavailableReason,
  },
  /**
   * The storage leg: its own network, node, aggregator and writer key. Every byte this service stores
   * goes through a client built from this block, never through the Seal client.
   */
  storage: {
    network: storageNet,
    rpc: storageRpc,
    aggregator: storageAggregator,
    /** A host means the upload relay; empty means direct-to-storage-node writes. */
    relay: storageRelay,
    writeTimeoutMs: positiveInt(process.env.STORAGE_WRITE_TIMEOUT_MS, storageOnMainnet ? 180_000 : 240_000),
    /** The key that signs storage writes. Unset means the same `SUI_KEY_FILE` writer holds the WAL. */
    keyFile: process.env.STORAGE_KEY_FILE ?? null,
    stepTimeoutMs: positiveInt(process.env.STORAGE_STEP_TIMEOUT_MS, storageOnMainnet ? 120_000 : 12_000),
  },
  walrus: {
    aggregator: NETWORKS.testnet.storage.aggregator,
    relay: NETWORKS.testnet.storage.relay,
    epochs: RETENTION.maxTermEpochs,
    /** The relay aborts an accepted write that is not certified inside this budget. */
    writeTimeoutMs: positiveInt(process.env.WALRUS_WRITE_TIMEOUT_MS, 240_000),
    /** Attempts per write. A retry after a timed-out upload resumes the registered blob: no second registration. */
    writeAttempts: positiveInt(process.env.WALRUS_WRITE_ATTEMPTS, 2),
    writeBackoffMs: positiveInt(process.env.WALRUS_WRITE_BACKOFF_MS, 2_000),
    /**
     * Off by default. When on and every relay attempt has failed, the blob goes to a public publisher
     * (testnet only) with `send_object_to` set to our writer, so a demo still publishes.
     */
    publisherFallback: /^(1|true|yes)$/i.test(process.env.WALRUS_FALLBACK_PUBLISHER ?? ""),
    publisher: process.env.WALRUS_PUBLISHER ?? "https://publisher.walrus-testnet.walrus.space",
  },
  /**
   * Morse is the CMS/storage kit the execution receipts are published through, so the audit trail is
   * content on Walrus "through Morse" (a publication, collection, entry), not a bare blob.
   */
  morse: {
    network: morseNet,
    publicationId: morsePublication,
    publisherCapId: process.env.MORSE_PUBLISHER_CAP_ID ?? null,
    collection: process.env.MORSE_COLLECTION ?? morseDef.collection,
    evidenceCollection: process.env.MORSE_EVIDENCE_COLLECTION ?? morseDef.evidenceCollection,
    /** The tip cap for the upload relay, in MIST. The relay charges a small tip per upload. */
    relayTipMaxMist: positiveInt(process.env.MORSE_RELAY_TIP_MAX_MIST, 100_000_000),
    /**
     * Off by default. When a Morse write has exhausted its attempts and this is on, the receipt falls
     * back to the raw Walrus blob. The writeback records which path produced it.
     */
    fallbackRawWalrus: /^(1|true|yes)$/i.test(process.env.MORSE_FALLBACK_RAW_WALRUS ?? ""),
  },
  limits: RETENTION,
  /** The selection the boot check validated, exposed so `/health` reports the same values it checked. */
  selection,
  /**
   * Trust anchors for sourced clauses: producer id (`github:owner/repo`) to HMAC secret.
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
