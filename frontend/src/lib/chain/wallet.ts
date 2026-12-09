import { getConnectorClient } from "@wagmi/core";
import { ARC } from "@/config";
import { wagmiConfig } from "@/lib/chain/arc";

/** Switches the injected wallet to Arc, adding the network with exact params if unknown. */
export async function switchToArc(): Promise<"switched" | "added" | "rejected"> {
  const client = await getConnectorClient(wagmiConfig);
  try {
    await client.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: ARC.idHex }],
    });
    return "switched";
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code !== 4902) return "rejected";
  }
  await client.request({
    method: "wallet_addEthereumChain",
    params: [
      {
        chainId: ARC.idHex,
        chainName: ARC.name,
        nativeCurrency: ARC.nativeCurrency,
        rpcUrls: [ARC.rpcUrl],
        blockExplorerUrls: [ARC.explorerUrl],
      },
    ],
  });
  return "added";
}
