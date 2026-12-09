/**
 * Deploy-time configuration that must not be baked into a bundle. The row is
 * served next to the app (public/runtime-config.json, gitignored) so a build
 * can be moved between environments without recompiling or leaking a token.
 */
interface RuntimeConfig {
  apiToken?: string;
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

export function runtimeConfig() {
  pending ??= load();
  return pending;
}

/** Token for mutating protocol calls; null when the deployment did not provide one. */
export async function mutationToken(): Promise<string | null> {
  const config = await runtimeConfig();
  return config.apiToken?.trim() || null;
}
