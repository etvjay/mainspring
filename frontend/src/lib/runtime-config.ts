/**
 * Deploy-time configuration that must not be baked into a bundle. The row is
 * served next to the app (public/runtime-config.json, gitignored) so a build
 * can be moved between environments without recompiling or leaking a token.
 */
interface RuntimeConfig {
  apiBase?: string;
  /** Party role: create, sign, open, evidence, withdraw. */
  partyToken?: string;
  /** Verifier role: verify and decision only. */
  verifierToken?: string;
  /**
   * Draft-only token for the published build: create and register an agreement,
   * nothing else. Rate limited and capped server-side, so it can ship publicly.
   */
  publicToken?: string;
}

let pending: Promise<RuntimeConfig> | null = null;

async function load(): Promise<RuntimeConfig> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}runtime-config.json`, { cache: "no-store" });
    if (!response.ok) return {};
    return (await response.json()) as RuntimeConfig;
  } catch {
    return {};
  }
}

export function runtimeConfig(): Promise<RuntimeConfig> {
  pending ??= load().then((config) => {
    // a missing or unreachable row is not a configuration: retry next time
    if (!config.partyToken && !config.verifierToken && !config.publicToken && !config.apiBase) pending = null;
    return config;
  });
  return pending;
}

export type ApiRole = "party" | "verifier";

/** Role-scoped token for one mutating call; null when the deployment did not provide it. */
export async function mutationToken(role: ApiRole): Promise<string | null> {
  const config = await runtimeConfig();
  const raw = role === "verifier" ? config.verifierToken : config.partyToken;
  return raw?.trim() || null;
}

/**
 * Token for the one write the published sandbox allows: drafting an agreement.
 * Falls back to the public token when the deployment has no party token, so a
 * judge can create and register from the live site without any other access.
 */
export async function draftToken(): Promise<string | null> {
  const config = await runtimeConfig();
  return (config.partyToken ?? config.publicToken)?.trim() || null;
}

/** True when this deployment can draft but holds no party or verifier token. */
export async function isPublicSandbox(): Promise<boolean> {
  const config = await runtimeConfig();
  const party = config.partyToken?.trim();
  const publicToken = config.publicToken?.trim();
  return Boolean(publicToken) && !party;
}
