/**
 * Deploy-time configuration that must not be baked into a bundle. The row is
 * served next to the app (public/runtime-config.json, gitignored) so a build
 * can be moved between environments without recompiling or leaking a token.
 */
interface RuntimeConfig {
  /** Token that grants both roles; local development only. */
  apiToken?: string;
  /** Party authority: draft, upload evidence, commit. */
  partyToken?: string;
  /** Verifier authority: evaluate sealed evidence. */
  verifierToken?: string;
  /** Public, disposable token: evidence upload and commit for one sandbox agreement only. */
  demoToken?: string;
  /** The one agreement the demo token may touch. */
  demoAgreementId?: string;
  /** Overrides the build-time API base when the service moves. */
  apiBase?: string;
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
    if (!config.partyToken && !config.verifierToken && !config.apiBase) pending = null;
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

/** Public demo token: no authority beyond evidence upload for its one sandbox agreement. */
export async function demoToken(): Promise<string | null> {
  const config = await runtimeConfig();
  return config.demoToken?.trim() || null;
}

export async function demoAgreementId(): Promise<string | null> {
  const config = await runtimeConfig();
  return config.demoAgreementId?.trim() || null;
}
