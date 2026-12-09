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
