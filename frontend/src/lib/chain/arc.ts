import { createConfig, http } from "wagmi";
import { createPublicClient } from "viem";
import { injected } from "wagmi/connectors";
import type { Chain } from "viem";
import { ARC } from "@/config";

export const arcTestnet: Chain = {
  id: ARC.id,
  name: ARC.name,
  nativeCurrency: ARC.nativeCurrency,
  rpcUrls: {
    default: { http: [ARC.rpcUrl], webSocket: [ARC.wsUrl] },
  },
  blockExplorers: {
    default: { name: "Arc Explorer", url: ARC.explorerUrl },
  },
  testnet: true,
};

export const wagmiConfig = createConfig({
  chains: [arcTestnet],
  connectors: [injected({ shimDisconnect: true })],
  transports: {
    [arcTestnet.id]: http(ARC.rpcUrl, { batch: true, retryCount: 2 }),
  },
  ssr: false,
});

export const arcPublicClient = createPublicClient({
  chain: arcTestnet,
  transport: http(ARC.rpcUrl),
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
