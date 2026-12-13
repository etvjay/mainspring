/**
 * Every network this project can address, in one table.
 *
 * Arc carries the money, Sui carries Seal's policy and key servers, and Walrus carries the bytes. The
 * three moved to different networks at different times, which is exactly how a deployment ends up
 * claiming one network while its explorer, its RPC or its Seal key server belongs to another. So the
 * table below is the only place these values live, and `networkProblems` refuses a selection whose
 * legs contradict each other.
 *
 * Nothing here reads the environment: the caller passes a selection in, so the same checks run in the
 * API at boot, in the deploy scripts before a transaction, and in the tests.
 */
export type NetworkName = "testnet" | "mainnet";

export interface ArcNetwork {
  chainId: number;
  /** The wallet's name for the chain, not the product's. */
  name: string;
  rpc: string;
  ws: string;
  explorer: string;
  /** ERC-20 view of Arc's native USDC, six decimals. */
  usdc: `0x${string}`;
  nativeCurrency: { name: string; symbol: "USDC"; decimals: 18 };
  testnet: boolean;
  /** Hosts known to belong to this network, used to catch an endpoint from the other one. */
  rpcHosts: readonly string[];
  explorerHosts: readonly string[];
}

export interface SealNetwork {
  network: NetworkName;
  rpc: string;
  /** Null means the policy package is not published on this Sui network. Never a testnet id on mainnet. */
  packageId: `0x${string}` | null;
  keyServerIds: readonly string[];
  threshold: number;
  available: boolean;
  /** Why Seal cannot run on this network. Null when it can. */
  unavailableReason: string | null;
}

export interface StorageNetwork {
  network: NetworkName;
  suiRpc: string;
  aggregator: string;
  relay: string;
  /** Walrus epoch length: one day on testnet, two weeks on mainnet. */
  epochSeconds: number;
  epochLabel: string;
}

export interface MorseNetwork {
  network: NetworkName;
  /** Null when no publication exists on this network yet. */
  publicationId: `0x${string}` | null;
  collection: string;
  evidenceCollection: string;
}

/** A deployed registry, with the chain read that settled it. */
export interface RegistryDeployment {
  address: `0x${string}`;
  txHash: `0x${string}`;
  blockNumber: number;
  gasUsed: number;
  /** Deployed runtime bytecode size, read back from the chain. */
  bytecodeBytes: number;
  /** Which registry selectors were found in that bytecode, read back rather than assumed. */
  verifiedSelectors: readonly string[];
}

export interface NetworkDefinition {
  name: NetworkName;
  label: string;
  arc: ArcNetwork;
  /** The registry this service uses on the network. A compiled default, overridable by REGISTRY_ADDRESS. */
  registry: RegistryDeployment;
  /**
   * The address that signs the graded verdict on this network. A draft must name it, because the
   * registry accepts exactly one signature and it must be the key the deployed verifier holds.
   */
  verifier: `0x${string}`;
  seal: SealNetwork;
  storage: StorageNetwork;
  morse: MorseNetwork;
}

/** Arc uses the same USDC predeploy on both networks. */
export const ARC_USDC = "0x3600000000000000000000000000000000000000" as const;

/** The four Seal key servers our testnet policy package accepts, three of four required. */
const SEAL_TESTNET_KEY_SERVERS = [
  "0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75",
  "0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8",
  "0x6068c0acb197dddbacd4746a9de7f025b2ed5a5b6c1b1ab44dade4426d141da2",
  "0x5466b7df5c15b508678d51496ada8afab0d6f70a01c10613123382b1b8131007",
] as const;

export const NETWORKS: Record<NetworkName, NetworkDefinition> = {
  testnet: {
    name: "testnet",
    label: "Arc testnet",
    registry: {
      // The countersigning deployment the live API indexes: payee acceptance plus the document pack.
      address: "0x2d5fc950ebf9979e45cda6207af471df22c26089",
      txHash: "0x90d1e96ba5881e62098b407a8bb069a2d26576b8d59d565af0c803c572947d1d",
      blockNumber: 77089285,
      gasUsed: 0,
      bytecodeBytes: 0,
      verifiedSelectors: ["acceptAgreement", "commitDocumentPack", "attestGraded"],
    },
    // The verifier the live testnet service and the CI attestation job hold
    // (scripts/auto-verify/agreements/arc-testnet.json names the same address).
    verifier: "0xd1a521f4fd67d3fc5b1d10a8bcf405e19c9e15bd",
    arc: {
      chainId: 5042002,
      name: "Arc Testnet",
      rpc: "https://rpc.testnet.arc.io",
      ws: "wss://rpc.testnet.arc.io",
      explorer: "https://explorer.testnet.arc.io",
      usdc: ARC_USDC,
      nativeCurrency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
      testnet: true,
      rpcHosts: ["rpc.testnet.arc.io", "rpc.testnet.arc.network"],
      explorerHosts: ["explorer.testnet.arc.io"],
    },
    seal: {
      network: "testnet",
      rpc: "https://fullnode.testnet.sui.io:443",
      packageId: "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
      keyServerIds: SEAL_TESTNET_KEY_SERVERS,
      threshold: 3,
      available: true,
      unavailableReason: null,
    },
    storage: {
      network: "testnet",
      suiRpc: "https://fullnode.testnet.sui.io:443",
      aggregator: "https://aggregator.walrus-testnet.walrus.space",
      relay: "https://upload-relay.testnet.walrus.space",
      epochSeconds: 24 * 60 * 60,
      epochLabel: "day",
    },
    morse: {
      network: "testnet",
      publicationId: null,
      collection: "receipts",
      evidenceCollection: "evidence",
    },
  },
  mainnet: {
    name: "mainnet",
    label: "Arc mainnet",
    registry: {
      // Deployed by the owner on Arc mainnet chain 5042. Verified by reading the runtime bytecode back:
      // 9211 bytes, containing acceptAgreement (8dbe1a11), commitDocumentPack (79e09a2a) and
      // attestGraded (80accb1b). The same contract source as the testnet countersigning deployment.
      address: "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7",
      txHash: "0xe05ce593c263aee62ceda0d6ecb302a62ad6a21a106591132cc61d223b0b6f91",
      blockNumber: 36131197,
      gasUsed: 2048392,
      bytecodeBytes: 9211,
      verifiedSelectors: ["acceptAgreement", "commitDocumentPack", "attestGraded"],
    },
    // The verifier named by the one executed mainnet agreement (0x9816c037…38fead); its attestGraded
    // transaction was sent from this address. No other key has attested on chain 5042.
    verifier: "0xfbddec9af547c5630911ebf0b18626a787561a7c",
    arc: {
      chainId: 5042,
      name: "Arc",
      rpc: "https://rpc.mainnet.arc.io",
      ws: "wss://rpc.mainnet.arc.io",
      explorer: "https://explorer.arc.io",
      usdc: ARC_USDC,
      nativeCurrency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
      testnet: false,
      rpcHosts: ["rpc.mainnet.arc.io"],
      explorerHosts: ["explorer.arc.io"],
    },
    seal: {
      network: "mainnet",
      rpc: "https://fullnode.mainnet.sui.io:443",
      // Deliberately null until the vendored policy package is published on Sui mainnet and a mainnet
      // key server is configured. A testnet package id here would make the API claim a privacy leg it
      // cannot run.
      packageId: null,
      keyServerIds: [],
      threshold: 0,
      available: false,
      unavailableReason:
        "the Seal policy package is not published on Sui mainnet and no mainnet key server is configured",
    },
    storage: {
      network: "mainnet",
      suiRpc: "https://fullnode.mainnet.sui.io:443",
      aggregator: "https://aggregator.walrus-mainnet.walrus.space",
      relay: "https://upload-relay.mainnet.walrus.space",
      epochSeconds: 14 * 24 * 60 * 60,
      epochLabel: "two weeks",
    },
    morse: {
      network: "mainnet",
      publicationId: "0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d",
      collection: "receipts",
      evidenceCollection: "evidence",
    },
  },
};

export function networkDefinition(name: NetworkName): NetworkDefinition {
  return NETWORKS[name];
}

/** Parse a network name. An empty value is the testnet default; anything else unrecognised is fatal. */
export function parseNetwork(raw: string | undefined, label = "NETWORK"): NetworkName {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "testnet";
  if (value === "testnet" || value === "mainnet") return value;
  throw new Error(`${label} must be "testnet" or "mainnet" (got "${raw}")`);
}

export interface NetworkSelection {
  /** The default every leg inherits. */
  network: NetworkName;
  arc: {
    network: NetworkName;
    chainId: number;
    rpc: string;
    explorer: string;
    usdc: string;
    /** Empty means no registry is configured for this network. */
    registry: string;
  };
  seal: {
    network: NetworkName;
    packageId: string | null;
    keyServerIds: readonly string[];
    rpc: string;
  };
  storage: {
    network: NetworkName;
    suiRpc: string;
    aggregator: string;
    relay: string;
  };
  morse: {
    network: NetworkName;
    publicationId: string | null;
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

/** True when the host names a different network than the one selected. Unknown hosts pass. */
function hostContradicts(url: string, selected: NetworkName): NetworkName | null {
  const host = hostOf(url);
  if (!host) return null;
  for (const name of ["testnet", "mainnet"] as const) {
    if (name === selected) continue;
    const definition = NETWORKS[name];
    if (definition.arc.rpcHosts.includes(host) || definition.arc.explorerHosts.includes(host)) return name;
    if (hostOf(definition.storage.aggregator) === host || hostOf(definition.storage.relay) === host) return name;
    if (hostOf(definition.storage.suiRpc) === host || hostOf(definition.seal.rpc) === host) return name;
  }
  return null;
}

/**
 * Every reason the selection is internally inconsistent, in plain sentences. Empty means it may boot.
 *
 * The checks are about *pairings*, not about a leg being on another network: storage on mainnet while
 * Seal stays on testnet is a legitimate, declared split. A mainnet RPC with a testnet explorer, a
 * mainnet Seal package with a testnet key server, or a mainnet storage endpoint with a testnet SUI node
 * are not.
 */
export function networkProblems(selection: NetworkSelection): string[] {
  const problems: string[] = [];
  const arc = NETWORKS[selection.arc.network].arc;
  const seal = NETWORKS[selection.seal.network].seal;
  const storage = NETWORKS[selection.storage.network].storage;

  if (selection.arc.chainId !== arc.chainId) {
    problems.push(`arc chain id ${selection.arc.chainId} does not match ${selection.arc.network}: ${arc.chainId}`);
  }
  const arcRpcWrong = hostContradicts(selection.arc.rpc, selection.arc.network);
  if (arcRpcWrong) {
    problems.push(`arc rpc ${selection.arc.rpc} belongs to ${arcRpcWrong}, not ${selection.arc.network}`);
  }
  const arcExplorerWrong = hostContradicts(selection.arc.explorer, selection.arc.network);
  if (arcExplorerWrong) {
    problems.push(
      `arc explorer ${selection.arc.explorer} belongs to ${arcExplorerWrong}, not ${selection.arc.network}`,
    );
  }
  if (selection.arc.usdc.toLowerCase() !== arc.usdc.toLowerCase()) {
    problems.push(`arc usdc ${selection.arc.usdc} is not the ${selection.arc.network} predeploy ${arc.usdc}`);
  }
  // A package id may be operator-supplied on a network with no compiled deployment, but the key
  // servers may not come from the other network. That pairing is the failure this check exists for.
  if (selection.seal.packageId && seal.packageId && selection.seal.packageId.toLowerCase() !== seal.packageId) {
    problems.push(
      `seal package ${selection.seal.packageId} is not the ${selection.seal.network} package ${seal.packageId}`,
    );
  }
  if (selection.seal.packageId && selection.seal.keyServerIds.length === 0) {
    problems.push(`seal package ${selection.seal.packageId} has no key server to pair with`);
  }
  if (selection.seal.keyServerIds.length > 0 && !selection.seal.packageId) {
    problems.push(`seal key servers are configured but no ${selection.seal.network} package id is`);
  }
  const other: NetworkName = selection.seal.network === "mainnet" ? "testnet" : "mainnet";
  const foreign = new Set(NETWORKS[other].seal.keyServerIds.map((id) => id.toLowerCase()));
  const wrong = selection.seal.keyServerIds.filter((id) => foreign.has(id.toLowerCase()));
  if (wrong.length > 0) {
    problems.push(`seal key server ${wrong[0]} belongs to ${other}, not ${selection.seal.network}`);
  }
  const sealRpcWrong = hostContradicts(selection.seal.rpc, selection.seal.network);
  if (sealRpcWrong) {
    problems.push(`seal rpc ${selection.seal.rpc} belongs to ${sealRpcWrong}, not ${selection.seal.network}`);
  }
  for (const [label, url] of [
    ["storage aggregator", selection.storage.aggregator],
    ["storage relay", selection.storage.relay],
    ["storage sui rpc", selection.storage.suiRpc],
  ] as const) {
    const wrong = hostContradicts(url, selection.storage.network);
    if (wrong) problems.push(`${label} ${url} belongs to ${wrong}, not ${selection.storage.network}`);
  }
  if (selection.morse.publicationId && selection.morse.network !== selection.storage.network) {
    problems.push(`morse publication is on ${selection.morse.network} but storage is on ${selection.storage.network}`);
  }
  if (selection.arc.registry && !/^0x[0-9a-fA-F]{40}$/.test(selection.arc.registry)) {
    problems.push(`registry "${selection.arc.registry}" is not a 0x-prefixed 20-byte address`);
  }
  return problems;
}

/** Throws with every problem at once, so a boot failure names the whole inconsistent set. */
export function assertNetwork(selection: NetworkSelection): void {
  const problems = networkProblems(selection);
  if (problems.length > 0) {
    throw new Error(`inconsistent network configuration:\n- ${problems.join("\n- ")}`);
  }
}

/** The EIP-3085 parameters a wallet needs for one network. */
export function walletChain(name: NetworkName): {
  chainId: string;
  chainName: string;
  nativeCurrency: { name: string; symbol: "USDC"; decimals: 18 };
  rpcUrls: string[];
  blockExplorerUrls: string[];
} {
  const { arc } = NETWORKS[name];
  return {
    chainId: `0x${arc.chainId.toString(16)}`,
    chainName: arc.name,
    nativeCurrency: arc.nativeCurrency,
    rpcUrls: [arc.rpc],
    blockExplorerUrls: [arc.explorer],
  };
}
