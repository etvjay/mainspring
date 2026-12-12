/**
 * App-level configuration only. Chain identity, EIP-712 domain, ABIs and Walrus
 * retention live in packages/shared — the single source of truth this repo shares
 * with the backend and contracts.
 */
import { ARC, DEPLOYED_REGISTRY, REGISTRY_ENV_VAR, WALRUS, eip712Domain, registryFromEnv } from "@mainspring/shared";

export { ARC, WALRUS };
export const REGISTRY_ADDRESS = registryFromEnv(import.meta.env) || DEPLOYED_REGISTRY;
export const EIP712_DOMAIN = eip712Domain(REGISTRY_ADDRESS);
export const registryConfigured = Boolean(REGISTRY_ADDRESS);

/**
 * Live protocol by default. Sample data is opt-in only: a build that forgets
 * the flag must never render invented amounts next to real registry state.
 */
export function resolveApiMode(value: string | undefined): "mock" | "http" {
  return value === "mock" ? "mock" : "http";
}

export const API = {
  mode: resolveApiMode(import.meta.env.VITE_API_MODE),
  baseUrl: (import.meta.env.VITE_API_BASE ?? import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8787").replace(
    /\/$/,
    "",
  ),
} as const;

export const APP = {
  mockLatencyMs: 420,
  /** Where the registry address comes from; shown in the chain panel. */
  registryEnvVar: REGISTRY_ENV_VAR,
} as const;

export { explorerTxUrl as explorerTx, explorerAddressUrl as explorerAddress, walrusBlobUrl as walrusBlob } from "@mainspring/shared";
