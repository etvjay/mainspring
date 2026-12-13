/**
 * One wallet state, shared by the top bar's control and any page that needs the connected address.
 *
 * The shell owns connection; pages only read. That way the wizard and the participate flow preview
 * "your wallet pays" from the same value the chip shows, and can never disagree with it.
 */
import { NETWORKS } from "../content/networks";
import { selectedNetwork } from "./network-store";
import { type Eip1193Provider, isArc } from "./wallet";

export type WalletStatus = "idle" | "connecting" | "unavailable" | "connected" | "error";

export interface WalletSnapshot {
  status: WalletStatus;
  address: string | null;
  chainId: number | null;
  providerName: string | null;
  provider: Eip1193Provider | null;
  message: string | null;
}

const idle: WalletSnapshot = {
  status: "idle",
  address: null,
  chainId: null,
  providerName: null,
  provider: null,
  message: null,
};

let snapshot: WalletSnapshot = idle;
const listeners = new Set<(value: WalletSnapshot) => void>();

export const walletStore = {
  get(): WalletSnapshot {
    return snapshot;
  },
  set(next: Partial<WalletSnapshot>): WalletSnapshot {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  },
  subscribe(listener: (value: WalletSnapshot) => void): () => void {
    listeners.add(listener);
    listener(snapshot);
    return () => listeners.delete(listener);
  },
};

/** The address a wizard should prefill, or empty: only a wallet on Arc is a usable payer here. */
export function connectedPayer(): string {
  const state = walletStore.get();
  return state.status === "connected" && state.address ? state.address : "";
}

/**
 * What still stands between a visitor and a participation run, or null when nothing does.
 * A wallet that is connected on another chain is a different answer from no wallet at all.
 */
export function participationBlocked(state: WalletSnapshot): string | null {
  const { name, chainId } = NETWORKS[selectedNetwork()].arc;
  if (state.status !== "connected" || !state.address) {
    return `Participation is gated by a wallet on ${name}. Open the wallet control in the top bar to connect.`;
  }
  if (!isArc(state.chainId)) {
    return `This wallet is on chain ${state.chainId ?? "?"}. Open the wallet control in the top bar and switch to ${name} (chain ${chainId}).`;
  }
  return null;
}
