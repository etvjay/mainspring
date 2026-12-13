/**
 * Single source of truth for the Arc chain parameters a component needs. The values themselves live in
 * `network.ts`; this module exposes the testnet view under the names existing callers use, plus
 * `arcFor(network)` for a caller that follows the selected network.
 */
import { NETWORKS, type NetworkName } from "./network.ts";

/** Node reads ARC_* overrides; a browser bundle has no process and falls through to the defaults. */
const env = (key: string): string | undefined => (typeof process === "undefined" ? undefined : process.env[key]);

const TESTNET = NETWORKS.testnet.arc;

export const ARC_CHAIN = {
  id: TESTNET.chainId,
  name: "Arc",
  rpc: env("ARC_RPC") ?? TESTNET.rpc,
  ws: env("ARC_WS") ?? TESTNET.ws,
  explorer: env("ARC_EXPLORER") ?? TESTNET.explorer,
  nativeCurrency: TESTNET.nativeCurrency,
  /** ERC-20 view of Arc's native USDC, 6 decimals, unlike the 18-decimal native balance. */
  usdc: (env("ARC_USDC") ?? TESTNET.usdc) as `0x${string}`,
} as const;

/** The same shape for whichever network a component is pointed at. */
export function arcFor(
  network: NetworkName,
  overrides: { rpc?: string; ws?: string; explorer?: string; usdc?: string } = {},
) {
  const arc = NETWORKS[network].arc;
  return {
    id: arc.chainId,
    name: arc.name,
    rpc: overrides.rpc ?? arc.rpc,
    ws: overrides.ws ?? arc.ws,
    explorer: overrides.explorer ?? arc.explorer,
    nativeCurrency: arc.nativeCurrency,
    usdc: (overrides.usdc ?? arc.usdc) as `0x${string}`,
    testnet: arc.testnet,
  } as const;
}

/**
 * The deployed registry this source tree builds. Deployed from commit 9648b73 (spec v0.2 §6
 * conformance: a rejection reopens, payment opens the next stage, completion is observable) and
 * source-verified on Sourcify with exact_match.
 * Previous deployments: 0xe061688ea455d9b13801f7b52b99407d9514ad62 (v1.1, commit 672e6d6) and
 * 0x962e621945ba4c0108194be7b4c320be0a84628a (before canonical-signature enforcement). Neither
 * held value that needed migrating.
 *
 * This is the testnet address. A mainnet deployment has no compiled default: the owner supplies it as
 * REGISTRY_ADDRESS and the API refuses to boot on mainnet without one.
 */
export const REGISTRY_ADDRESS = "0xda9B33c3122f706EEc69c804ad920736C4499CBf" as const;
export const REGISTRY_DEPLOYMENT = {
  address: REGISTRY_ADDRESS,
  txHash: "0x6db59301816f0a72446116e5af5c93ba6f92f44a39702d6d005b71e1c151c56c",
  blockNumber: 76575833,
  gasUsed: 1_518_135,
  commit: "9648b73",
  domainSeparator: "0x67b1dd4f84789823210f724cdba612f67573d5adeeb4b16dae8feb92075b494b",
} as const;

/**
 * The graded registry: the same contract source as `REGISTRY_ADDRESS`, built with
 * `attestGraded` and the `GradedEventAttestation` typehash. The live v1.1 registry above does not
 * expose graded settlement, so anything that pays a fraction (the in-app demo) must target this
 * one. The default is the countersigning deployment (payee acceptance plus the document pack
 * commitment, deployed 2026-12-13); `ARC_GRADED_REGISTRY` overrides it for a fresh deploy, and the
 * service reports whichever it is using at `/health`.
 */
export const GRADED_REGISTRY_ADDRESS = (env("ARC_GRADED_REGISTRY") ??
  "0x2d5fc950ebf9979e45cda6207af471df22c26089") as `0x${string}`;

export const EIP712_DOMAIN_NAME = "ReactiveEventProtocol";
export const EIP712_DOMAIN_VERSION = "1";

export function eip712Domain(verifyingContract: `0x${string}` | "", chainId: number = ARC_CHAIN.id) {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId,
    /** An unconfigured build still produces a well-formed domain for display. */
    verifyingContract: (verifyingContract || "0x0000000000000000000000000000000000000000") as `0x${string}`,
  } as const;
}

/** Walrus retention limits, mirrored by the contract's MAX_TERM_EPOCHS. */
export const RETENTION = {
  maxTermEpochs: 53,
  disputeTailSeconds: 30 * 24 * 60 * 60,
  epochSeconds: NETWORKS.testnet.storage.epochSeconds,
} as const;

/**
 * Frontend-facing view of the same chain. Kept as a derived object so the console and the
 * backend cannot drift: every field resolves from ARC_CHAIN above. This is the testnet view; a
 * caller that follows the visitor's selection uses `ARC_FOR(network)` in the site's own module.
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
  aggregatorUrl: NETWORKS.testnet.storage.aggregator,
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
