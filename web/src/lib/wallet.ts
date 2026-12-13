/**
 * Wallet connection over EIP-1193, discovered through EIP-6963.
 *
 * Arc is an EVM chain (id 5042002), so an injected provider is the whole path: no relay, no account
 * server. Every failure below is returned as a named state instead of a thrown guess, because "no
 * wallet installed" and "wallet on the wrong chain" need different words on screen.
 */
import { NETWORKS, type NetworkName } from "../content/networks";
import { selectedNetwork } from "./network-store";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
}

export interface ProviderInfo {
  uuid: string;
  name: string;
  icon?: string;
  provider: Eip1193Provider;
}

export type WalletState =
  | { status: "idle" }
  | { status: "connecting"; provider: ProviderInfo }
  | { status: "unavailable"; reason: string }
  | { status: "connected"; address: string; chainId: number; providerName: string }
  | { status: "error"; message: string; providerName: string };

/** One Arc network as a wallet needs it. USDC is the native gas token and uses 18 decimals natively. */
export function walletChainFor(network: NetworkName) {
  const arc = NETWORKS[network].arc;
  return {
    chainId: `0x${arc.chainId.toString(16)}`,
    chainName: arc.name,
    nativeCurrency: arc.nativeCurrency,
    rpcUrls: [arc.rpc],
    blockExplorerUrls: [arc.explorer],
  } as const;
}

/** The testnet parameters, kept as a named export for the console and its tests. */
export const ARC_WALLET_CHAIN = walletChainFor("testnet");

/** True when the wallet is on the network the visitor selected. */
export const isArc = (chainId: number | null, network: NetworkName = selectedNetwork()): boolean =>
  chainId === NETWORKS[network].arc.chainId;

/** EIP-6963 announcements carry an inline SVG icon; only an image data URL is ever used. */
export function parseAnnouncement(detail: unknown): ProviderInfo | null {
  if (!detail || typeof detail !== "object") return null;
  const record = detail as Record<string, unknown>;
  const info = record.info as Record<string, unknown> | undefined;
  const provider = record.provider as Eip1193Provider | undefined;
  if (!info || typeof info.uuid !== "string" || typeof info.name !== "string" || !provider?.request) return null;
  const icon = typeof info.icon === "string" && info.icon.startsWith("data:image/") ? info.icon : undefined;
  return { uuid: info.uuid, name: info.name, provider, ...(icon ? { icon } : {}) };
}

/**
 * Discover wallets announced through EIP-6963, falling back to `window.ethereum` for wallets that
 * predate the standard. Duplicate providers are dropped by object identity.
 */
export function discoverProviders(
  target: Window & { ethereum?: Eip1193Provider },
  waitMs = 250,
): Promise<ProviderInfo[]> {
  const found: ProviderInfo[] = [];
  const seen = new Set<Eip1193Provider>();
  const add = (info: ProviderInfo) => {
    if (seen.has(info.provider)) return;
    seen.add(info.provider);
    found.push(info);
  };
  const onAnnounce = (event: Event) => {
    const info = parseAnnouncement((event as CustomEvent).detail);
    if (info) add(info);
  };
  target.addEventListener("eip6963:announceProvider", onAnnounce as EventListener);
  target.dispatchEvent(new Event("eip6963:requestProvider"));
  return new Promise((resolve) => {
    window.setTimeout(() => {
      target.removeEventListener("eip6963:announceProvider", onAnnounce as EventListener);
      if (found.length === 0 && target.ethereum?.request) {
        add({ uuid: "injected", name: "Browser wallet", provider: target.ethereum });
      }
      resolve(found);
    }, waitMs);
  });
}

const messageOf = (error: unknown): string => {
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message).split("\n")[0] ?? "the wallet refused";
  }
  return String(error);
};

/** EIP-1193 errors carry a numeric code; a user rejection is 4001 and is not an error to shout about. */
export const isUserRejection = (error: unknown): boolean =>
  Boolean(error && typeof error === "object" && (error as { code?: number }).code === 4001);

export async function readAccounts(provider: Eip1193Provider): Promise<string[]> {
  const accounts = (await provider.request({ method: "eth_accounts" })) as string[] | undefined;
  return Array.isArray(accounts) ? accounts.filter((entry) => typeof entry === "string") : [];
}

export async function readChainId(provider: Eip1193Provider): Promise<number | null> {
  const hex = (await provider.request({ method: "eth_chainId" })) as string | undefined;
  const value = Number(hex);
  return Number.isFinite(value) ? value : null;
}

export interface ConnectResult {
  address: string;
  chainId: number | null;
}

/** Ask for accounts. A rejection is reported as a value, so a page can say "you closed the wallet". */
export async function connectProvider(provider: Eip1193Provider): Promise<ConnectResult> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[] | undefined;
  const address = Array.isArray(accounts) ? accounts[0] : undefined;
  if (!address) throw new Error("the wallet returned no account");
  const chainId = await readChainId(provider).catch(() => null);
  return { address, chainId };
}

/**
 * Move the wallet to the selected Arc network: switch first, and only add the chain when the wallet
 * says it does not know it (4902). Any other refusal is returned with the wallet's own words.
 */
export async function switchToArc(
  provider: Eip1193Provider,
  network: NetworkName = selectedNetwork(),
): Promise<{ ok: true } | { ok: false; message: string }> {
  const target = walletChainFor(network);
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: target.chainId }] });
    return { ok: true };
  } catch (error) {
    const code = error && typeof error === "object" ? (error as { code?: number }).code : undefined;
    if (code === 4902) {
      try {
        await provider.request({ method: "wallet_addEthereumChain", params: [target] });
        return { ok: true };
      } catch (addError) {
        return { ok: false, message: messageOf(addError) };
      }
    }
    return { ok: false, message: messageOf(error) };
  }
}

/** Trim an address for a chip without hiding which end it is: six and four characters. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
