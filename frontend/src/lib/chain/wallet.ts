import { getChainId, getConnectorClient, getWalletClient, switchChain } from "@wagmi/core";
import { ARC } from "@mainspring/shared";
import type { Address, WalletClient } from "viem";
import { wagmiConfig } from "@/lib/chain/arc";

/**
 * Switches the injected wallet to Arc, adding the network with exact params if unknown. Both calls
 * are plain provider requests, so the connector's base client is the right client here.
 */
export async function switchToArc(): Promise<"switched" | "added" | "rejected"> {
  const client = await getConnectorClient(wagmiConfig);
  const request = client;
  try {
    await request.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: ARC.idHex }],
    });
    return "switched";
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code !== 4902) return "rejected";
  }
  await request.request({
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

export const WALLET_REJECTED = "You rejected the request in your wallet, so nothing was sent.";
export const WALLET_WRONG_NETWORK = `Your wallet is not on ${ARC.name} (chain ${ARC.id}). Switch it to that network and try again.`;
export const WALLET_NOT_CONNECTED =
  "Connect the party's wallet first: this console signs with the wallet and holds no key in the page.";

/** The message the page shows for a wallet failure, instead of a raw provider error. */
export function walletFailure(error: unknown): Error {
  const typed = error as { code?: number; name?: string; message?: string; shortMessage?: string; details?: string };
  const text = [typed?.shortMessage, typed?.message, typed?.details].filter(Boolean).join(" ");
  if (typed?.code === 4001 || /user rejected|rejected the request|denied (the )?(transaction|message|request)/i.test(text)) {
    return new Error(WALLET_REJECTED);
  }
  if (
    typed?.code === 4902 ||
    /connectorchainmismatch|chainmismatch|chain (id )?mismatch|unrecognized chain|chains? not (configured|found)|wrong network/i.test(text)
  ) {
    return new Error(WALLET_WRONG_NETWORK);
  }
  if (/connector(notconnected|accountnotfound)|not connected|no (active )?connector/i.test(text)) {
    return new Error(WALLET_NOT_CONNECTED);
  }
  return error instanceof Error ? error : new Error(String(error));
}

type WagmiConfig = Parameters<typeof getWalletClient>[0];

/**
 * The connected wallet as a *wallet* client for Arc.
 *
 * `getConnectorClient` returns a viem base client: it reads, but it has no `sendTransaction`, so
 * building the writer from it makes every advertised wallet path fail before the wallet sees an
 * `eth_sendTransaction`. This is the client that owns the wallet actions, with the failure modes
 * the page can explain: a rejected prompt, a wallet on another network, or no wallet at all.
 */
export async function injectedWalletClient(config: WagmiConfig, account?: Address): Promise<WalletClient> {
  if (getChainId(config) !== ARC.id) {
    try {
      await switchChain(config, { chainId: ARC.id as never });
    } catch (error) {
      throw walletFailure(error);
    }
  }
  let client: Awaited<ReturnType<typeof getWalletClient>>;
  try {
    client = await getWalletClient(config, {
      chainId: ARC.id as never,
      ...(account ? { account } : {}),
    });
  } catch (error) {
    throw walletFailure(error);
  }
  if (typeof (client as { sendTransaction?: unknown }).sendTransaction !== "function") {
    throw new Error("The connected wallet client cannot send transactions. Reconnect the wallet; nothing was sent.");
  }
  return client as unknown as WalletClient;
}
