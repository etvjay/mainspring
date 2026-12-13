/**
 * Reads against the protocol service, with one rule: a failed read is an error the caller shows,
 * never an empty shape it treats as success.
 */
import { apiBaseFor } from "../content/settled";
import { selectedNetwork } from "./network-store";

/**
 * The public drafting token this build was compiled with. It is public by design (drafting only, capped,
 * rate limited), and it is still read from the build environment rather than committed. A build without
 * it can read and run the open demo, but cannot draft a wallet-funded agreement.
 */
const env = import.meta.env as Record<string, string | undefined>;
export function publicTokenFor(network: "testnet" | "mainnet"): string {
  const value = network === "mainnet" ? env.PUBLIC_API_TOKEN_MAINNET : env.PUBLIC_API_TOKEN;
  return (value ?? "").trim();
}

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  constructor(status: number, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function apiJson<T>(path: string, init?: RequestInit, timeoutMs = 20_000): Promise<T> {
  const network = selectedNetwork();
  const base = apiBaseFor(network);
  if (!base) {
    // Never fall through to the testnet service when the visitor chose mainnet: that would create the
    // agreement on the wrong chain and present it as theirs.
    throw new ApiError(
      503,
      `no ${network} service is configured yet, so this action did not run. Nothing was created and no wallet was asked to sign.`,
    );
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const token = publicTokenFor(network);
  const headers = new Headers(init?.headers);
  if (token && !headers.has("x-api-token")) headers.set("x-api-token", token);
  try {
    const response = await fetch(`${base}${path}`, { ...init, headers, signal: controller.signal });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const body = parsed as { error?: string; retryAfterSeconds?: number } | null;
      throw new ApiError(
        response.status,
        body?.error ?? response.statusText,
        typeof body?.retryAfterSeconds === "number" ? body.retryAfterSeconds : null,
      );
    }
    return parsed as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/** `GET /health`, narrowed to what the in-app reads. */
export interface Health {
  ok: boolean;
  network?: string;
  chainId: number;
  registry: string;
  explorer?: string;
  /** What this instance reports about each leg, for the switch's capability copy. */
  networks?: {
    selected: string;
    arc: { chainId: number; rpc: string; explorer: string; registry: string; configured: boolean };
    seal: { network: string; packageId: string | null; available: boolean; unavailableReason: string | null };
    storage: { network: string; aggregator: string };
  } | null;
  juror?: { configured?: boolean; model?: string | null; promptVersion?: string | null } | null;
  demo?: {
    configured?: boolean;
    registry?: string;
    explorer?: string;
    maxReleaseUsdc?: string;
    defaultReleaseUsdc?: string;
    recordedRuns?: number;
    storage?: string;
  } | null;
}
