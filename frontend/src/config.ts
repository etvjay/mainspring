/**
 * App-level configuration only. Chain identity, EIP-712 domain, ABIs and Walrus
 * retention live in packages/shared — the single source of truth this repo shares
 * with the backend and contracts.
 */
import { ARC, REGISTRY_ENV_VAR, WALRUS, eip712Domain, registryFromEnv } from "@reactive/shared";

export { ARC, WALRUS };
export const REGISTRY_ADDRESS = registryFromEnv(import.meta.env);
export const EIP712_DOMAIN = eip712Domain(REGISTRY_ADDRESS);
export const registryConfigured = REGISTRY_ADDRESS !== "";

export const API = {
  mode: (import.meta.env.VITE_API_MODE ?? "mock") as "mock" | "http",
  baseUrl: (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8787").replace(/\/$/, ""),
} as const;

export const APP = {
  name: "Clause",
  tagline: "Private milestone agreements",
  mockLatencyMs: 420,
  /** Where the registry address comes from; shown in the chain panel. */
  registryEnvVar: REGISTRY_ENV_VAR,
} as const;

export { explorerTxUrl as explorerTx, explorerAddressUrl as explorerAddress, walrusBlobUrl as walrusBlob } from "@reactive/shared";
