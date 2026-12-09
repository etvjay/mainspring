/**
 * Single source of truth for Arc chain parameters. Components import from here; nothing
 * hardcodes a chain id, RPC URL or contract address.
 */
/** Node reads ARC_* overrides; a browser bundle has no process and falls through to the defaults. */
const env = (key: string): string | undefined => (typeof process === "undefined" ? undefined : process.env[key]);

export const ARC_CHAIN = {
  id: 5042002,
  name: "Arc",
  rpc: env("ARC_RPC") ?? "https://rpc.testnet.arc.io",
  ws: env("ARC_WS") ?? "wss://rpc.testnet.arc.io",
  explorer: "https://explorer.testnet.arc.io",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  /** ERC-20 view of Arc's native USDC — 6 decimals, unlike the 18-decimal native balance. */
  usdc: (env("ARC_USDC") ?? "0x3600000000000000000000000000000000000000") as `0x${string}`,
} as const;

/** Distinct from the application name: milestone agreements are one consumer of the protocol. */
/**
 * The deployed registry this source tree builds. Deployed from commit 672e6d6 (hardened build:
 * canonical-signature enforcement) and source-verified on Sourcify with exact_match.
 * 0x962e621945ba4c0108194be7b4c320be0a84628a is deprecated — it predates the signature hardening
 * and never held real value, so nothing was migrated.
 */
export const REGISTRY_ADDRESS = "0xe061688ea455d9b13801f7b52b99407d9514ad62" as const;
export const REGISTRY_DEPLOYMENT = {
  address: REGISTRY_ADDRESS,
  txHash: "0x4546cda573b32bd9703172d7a3616aa44e25853ab4c6ead2f9491b80b769efba",
  blockNumber: 76385499,
  gasUsed: 1_345_668,
  commit: "672e6d6",
  domainSeparator: "0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5",
} as const;

export const EIP712_DOMAIN_NAME = "ReactiveEventProtocol";
export const EIP712_DOMAIN_VERSION = "1";

export function eip712Domain(verifyingContract: `0x${string}` | "") {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId: ARC_CHAIN.id,
    /** An unconfigured build still produces a well-formed domain for display. */
    verifyingContract: (verifyingContract || "0x0000000000000000000000000000000000000000") as `0x${string}`,
  } as const;
}

/** Walrus retention limits, mirrored by the contract's MAX_TERM_EPOCHS. */
export const RETENTION = {
  maxTermEpochs: 53,
  disputeTailSeconds: 30 * 24 * 60 * 60,
  epochSeconds: 24 * 60 * 60,
} as const;

/**
 * Frontend-facing view of the same chain. Kept as a derived object so the console and the
 * backend cannot drift: every field resolves from ARC_CHAIN above.
 */
export const ARC_CHAIN_ID = ARC_CHAIN.id;

export const ARC = {
  id: ARC_CHAIN.id,
  idHex: `0x${ARC_CHAIN.id.toString(16)}` as `0x${string}`,
  name: "Arc Testnet",
  shortName: "Arc",
  rpcUrl: ARC_CHAIN.rpc,
  wsUrl: ARC_CHAIN.ws,
  explorerUrl: ARC_CHAIN.explorer,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  /** ERC-20 view of the native token; 6 decimals, unlike the 18-decimal native balance. */
  erc20Usdc: ARC_CHAIN.usdc,
  minBaseFeeGwei: 20,
  cctpDomain: 26,
  testnet: true,
} as const;

export type HexAddress = `0x${string}`;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

/** The registry the console talks to, resolved from the frontend env. */
export const REGISTRY_ENV_VAR = "VITE_ARC_REGISTRY_ADDRESS" as const;

/** The deployed registry the console targets when the env does not override it. */
export const DEPLOYED_REGISTRY: HexAddress = REGISTRY_ADDRESS;

/** Validates an env-provided address; empty means "not deployed in this build". */
export function readAddress(value: string | undefined | null, label = "address"): HexAddress | "" {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error(`${label} must be a 0x-prefixed 20-byte address, received "${trimmed}"`);
  }
  return trimmed as HexAddress;
}

export function registryFromEnv(env: Record<string, string | undefined>): HexAddress | "" {
  return readAddress(env[REGISTRY_ENV_VAR], REGISTRY_ENV_VAR);
}

/** Walrus endpoints and retention parameters the console renders; retention comes from RETENTION. */
export const WALRUS = {
  aggregatorUrl: "https://aggregator.walrus-testnet.walrus.space",
  publisherUrl: "https://publisher.walrus-testnet.walrus.space",
  /** Testnet epochs are one day; mainnet epochs are 14 days. */
  epochSeconds: RETENTION.epochSeconds,
  epochLabel: "day",
  maxEpochs: RETENTION.maxTermEpochs,
  minEpochs: 5,
} as const;

export const explorerTxUrl = (hash: string) => `${ARC_CHAIN.explorer}/tx/${hash}`;
export const explorerAddressUrl = (address: string) => `${ARC_CHAIN.explorer}/address/${address}`;
export const walrusBlobUrl = (blobId: string) => `${WALRUS.aggregatorUrl}/v1/blobs/${blobId}`;
