/**
 * Single source of truth for Arc chain parameters. Components import from here; nothing
 * hardcodes a chain id, RPC URL or contract address.
 */
export const ARC_CHAIN = {
  id: 5042002,
  name: "Arc",
  rpc: process.env.ARC_RPC ?? "https://rpc.testnet.arc.io",
  ws: process.env.ARC_WS ?? "wss://rpc.testnet.arc.io",
  explorer: "https://explorer.testnet.arc.io",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  /** ERC-20 view of Arc's native USDC — 6 decimals, unlike the 18-decimal native balance. */
  usdc: process.env.ARC_USDC ?? "0x3600000000000000000000000000000000000000",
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

export function eip712Domain(verifyingContract: `0x${string}`) {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId: ARC_CHAIN.id,
    verifyingContract,
  } as const;
}

/** Walrus retention limits, mirrored by the contract's MAX_TERM_EPOCHS. */
export const RETENTION = {
  maxTermEpochs: 53,
  disputeTailSeconds: 30 * 24 * 60 * 60,
  epochSeconds: 24 * 60 * 60,
} as const;
