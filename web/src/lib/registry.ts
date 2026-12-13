/**
 * One place that knows which registry this site is talking to.
 *
 * The address used to be copied into the footer, the sidebar and the demo record, and it drifted:
 * after the registry was redeployed the site kept advertising the retired contract. So there is one
 * fallback constant here, and every surface that shows an address reads the live value from the
 * service at runtime. The fallback is only what a page shows when the service cannot answer, and it
 * says so in its tooltip.
 */
import { API_BASE, REGISTRY_FALLBACK } from "../content/settled";

export interface RegistryRead {
  address: string;
  /** Where the address came from: the service's `/health`, or the compiled fallback. */
  source: "api" | "fallback";
  /** Why the service could not answer, when source is "fallback". */
  error: string | null;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

let pending: Promise<RegistryRead> | null = null;

/** Read the registry the service is actually pointed at. Cached: one fetch per page load. */
export function readRegistry(): Promise<RegistryRead> {
  pending ??= fetch(`${API_BASE}/health`, { headers: { accept: "application/json" } })
    .then((response) => {
      if (!response.ok) throw new Error(`health returned ${response.status}`);
      return response.json() as Promise<{ registry?: unknown; demo?: { registry?: unknown } }>;
    })
    .then((body): RegistryRead => {
      const reported = [body?.demo?.registry, body?.registry].find(
        (value): value is string => typeof value === "string" && ADDRESS.test(value),
      );
      if (!reported) {
        return { address: REGISTRY_FALLBACK, source: "fallback", error: "the service did not report a registry" };
      }
      return { address: reported.toLowerCase(), source: "api", error: null };
    })
    .catch((error: unknown): RegistryRead => ({
      address: REGISTRY_FALLBACK,
      source: "fallback",
      error: error instanceof Error ? error.message : String(error),
    }));
  return pending;
}

/** `0x2d5fc950…6089`: the short form the shell and the footer use. */
export function shortRegistry(address: string, head = 10, tail = 4): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** Only for tests: forget the cached read so a second call hits the (mocked) service again. */
export function resetRegistryCache(): void {
  pending = null;
}
