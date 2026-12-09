/**
 * The single Arc entry. Chain id, RPC, explorer, EIP-712 domain and the registry
 * address all resolve from here; no component, route or backend module carries
 * its own copy. The address is read from the environment, never committed.
 */

export const ARC_CHAIN_ID = 5042002 as const;

export const ARC = {
  id: ARC_CHAIN_ID,
  idHex: `0x${ARC_CHAIN_ID.toString(16)}` as const,
  name: "Arc Testnet",
  shortName: "Arc",
  rpcUrl: "https://rpc.testnet.arc.io",
  wsUrl: "wss://rpc.testnet.arc.io",
  explorerUrl: "https://explorer.testnet.arc.io",
  /** Native gas token. 18 decimals natively; the ERC-20 interface is 6. */
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  erc20Usdc: "0x3600000000000000000000000000000000000000" as const,
  minBaseFeeGwei: 20,
  cctpDomain: 26,
  testnet: true,
} as const;

export const EIP712_DOMAIN_NAME = "ReactiveEventProtocol" as const;
export const EIP712_DOMAIN_VERSION = "1" as const;

export type HexAddress = `0x${string}`;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

/** Validates an env-provided address; empty means "not deployed in this build". */
export function readAddress(value: string | undefined | null, label = "address"): HexAddress | "" {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error(`${label} must be a 0x-prefixed 20-byte address, received "${trimmed}"`);
  }
  return trimmed as HexAddress;
}

export function eip712Domain(verifyingContract: HexAddress | "") {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId: ARC_CHAIN_ID,
    verifyingContract: (verifyingContract || ZERO_ADDRESS) as HexAddress,
  } as const;
}

/** The registry address the app should talk to, resolved from the frontend env. */
export const REGISTRY_ENV_VAR = "VITE_ARC_REGISTRY_ADDRESS" as const;

export function registryFromEnv(env: Record<string, string | undefined>): HexAddress | "" {
  return readAddress(env[REGISTRY_ENV_VAR], REGISTRY_ENV_VAR);
}

/**
 * Testnet deployment of ReactiveEventRegistry. An env-provided address wins;
 * this constant makes the live registry the default for the demo build.
 */
export const DEPLOYED_REGISTRY: HexAddress = "0xe061688ea455d9b13801f7b52b99407d9514ad62";

export const ARC_WALLET_PARAMS = {
  chainId: ARC.idHex,
  chainName: ARC.name,
  nativeCurrency: ARC.nativeCurrency,
  rpcUrls: [ARC.rpcUrl],
  blockExplorerUrls: [ARC.explorerUrl],
} as const;

/** Walrus retention is a protocol parameter: the UI must not invent its own. */
export const WALRUS = {
  aggregatorUrl: "https://aggregator.walrus-testnet.walrus.space",
  publisherUrl: "https://publisher.walrus-testnet.walrus.space",
  /** Testnet epochs are one day; mainnet epochs are 14 days. */
  epochSeconds: 24 * 60 * 60,
  epochLabel: "day",
  /** Contract ceiling from the spike: 53 epochs (742 days on mainnet). */
  maxEpochs: 53,
  minEpochs: 5,
} as const;

export const explorerTxUrl = (hash: string) => `${ARC.explorerUrl}/tx/${hash}`;
export const explorerAddressUrl = (address: string) => `${ARC.explorerUrl}/address/${address}`;
export const walrusBlobUrl = (blobId: string) => `${WALRUS.aggregatorUrl}/v1/blobs/${blobId}`;
