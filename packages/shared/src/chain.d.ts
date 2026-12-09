/**
 * Single source of truth for Arc chain parameters. Components import from here; nothing
 * hardcodes a chain id, RPC URL or contract address.
 */
export declare const ARC_CHAIN: {
  readonly id: 5042002;
  readonly name: "Arc";
  readonly rpc: string;
  readonly ws: string;
  readonly explorer: "https://explorer.testnet.arc.io";
  readonly nativeCurrency: {
    readonly name: "USDC";
    readonly symbol: "USDC";
    readonly decimals: 18;
  };
  /** ERC-20 view of Arc's native USDC — 6 decimals, unlike the 18-decimal native balance. */
  readonly usdc: string;
};
/** Distinct from the application name: milestone agreements are one consumer of the protocol. */
export declare const EIP712_DOMAIN_NAME = "ReactiveEventProtocol";
export declare const EIP712_DOMAIN_VERSION = "1";
export declare function eip712Domain(verifyingContract: `0x${string}`): {
  readonly name: "ReactiveEventProtocol";
  readonly version: "1";
  readonly chainId: 5042002;
  readonly verifyingContract: `0x${string}`;
};
/** Walrus retention limits, mirrored by the contract's MAX_TERM_EPOCHS. */
export declare const RETENTION: {
  readonly maxTermEpochs: 53;
  readonly disputeTailSeconds: number;
  readonly epochSeconds: number;
};
