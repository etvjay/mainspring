/**
 * The visitor's network choice.
 *
 * Testnet is the default, including when storage is unavailable or this module runs on the server.
 * The choice is one value in one place, so every consumer (API base, explorer link, wallet chain,
 * the wizard's funding check) reads the same answer instead of guessing from a build constant.
 */
import { isNetworkName, type NetworkName } from "../content/networks";

const KEY = "mainspring.network";
type Listener = (network: NetworkName) => void;

let current: NetworkName | null = null;
const listeners = new Set<Listener>();

function read(): NetworkName {
  if (typeof window === "undefined") return "testnet";
  try {
    // An explicit ?network= makes a choice shareable and lets a screenshot name its state.
    const fromUrl = new URLSearchParams(window.location.search).get("network");
    if (isNetworkName(fromUrl)) {
      window.localStorage.setItem(KEY, fromUrl);
      return fromUrl;
    }
    const stored = window.localStorage.getItem(KEY);
    return isNetworkName(stored) ? stored : "testnet";
  } catch {
    return "testnet";
  }
}

export function selectedNetwork(): NetworkName {
  current ??= read();
  return current;
}

export function setNetwork(network: NetworkName): void {
  if (selectedNetwork() === network) return;
  current = network;
  try {
    window.localStorage.setItem(KEY, network);
  } catch {
    // A blocked storage keeps the choice for this page; the switch still works.
  }
  for (const listener of listeners) listener(network);
}

export function onNetworkChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests: forget the in-memory value so the next read goes back to storage. */
export function resetNetworkCache(): void {
  current = null;
}
