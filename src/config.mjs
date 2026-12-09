// Frozen chain parameters. Frontend and contracts must not drift from these values.
export const ARC = {
  chainId: 5042002,
  rpc: process.env.ARC_RPC ?? "https://rpc.testnet.arc.io",
  ws: process.env.ARC_WS ?? "wss://rpc.testnet.arc.io",
  explorer: "https://explorer.testnet.arc.io",
  usdc: "0x3600000000000000000000000000000000000000",
  eip712: { name: "ArcMilestoneRegistry", version: "1" },
};

export const SUI = {
  network: "testnet",
  rpc: process.env.SUI_RPC ?? "https://fullnode.testnet.sui.io:443",
  packageId: process.env.SEAL_PACKAGE_ID ?? "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
  keyServers: [
    "0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75",
    "0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8",
    "0x6068c0acb197dddbacd4746a9de7f025b2ed5a5b6c1b1ab44dade4426d141da2",
    "0x5466b7df5c15b508678d51496ada8afab0d6f70a01c10613123382b1b8131007",
  ],
  threshold: 3,
};

export const WALRUS = {
  publisher: process.env.WALRUS_PUBLISHER ?? "https://publisher.walrus-testnet.walrus.space",
  aggregator: process.env.WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space",
  relay: process.env.WALRUS_RELAY ?? "https://upload-relay.testnet.walrus.space",
  epochs: 53,
};

export const LIMITS = {
  maxTermEpochs: 53,
  disputeTailSeconds: 30 * 24 * 60 * 60,
  epochSeconds: 24 * 60 * 60,
};

export const MODE = process.env.MODE ?? "local";
export const PORT = Number(process.env.PORT ?? 4000);
export const DATA_DIR = process.env.DATA_DIR ?? "data";
