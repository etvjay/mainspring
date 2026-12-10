import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARC_CHAIN, RETENTION } from "@mainspring/shared";

/** Walks up to the workspace root so `data/` means one place whether run from the root or a package. */
function repoRoot(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

export const root = repoRoot(dirname(fileURLToPath(import.meta.url)));

/** Resolves a path from configuration against the workspace root, never the caller's cwd. */
export function fromRoot(path: string): string {
  return isAbsolute(path) ? path : join(root, path);
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  /**
   * One token per authority. Mutations must present one as `x-api-token`; a party token can
   * register, evidence and withdraw but never attest, and only the verifier token can attest.
   * `API_TOKEN` is a development convenience that grants both. With none set the API signs on
   * behalf of any caller — acceptable on localhost, never behind a public URL.
   */
  apiTokens: {
    party: process.env.API_TOKEN_PARTY ?? null,
    verifier: process.env.API_TOKEN_VERIFIER ?? null,
    admin: process.env.API_TOKEN ?? null,
    /** Public by design: the hosted console ships this one so a stranger can run the demo flow. */
    demo: process.env.API_TOKEN_DEMO ?? null,
    demoAgreementId: process.env.DEMO_AGREEMENT_ID ?? null,
    demoRateLimit: Number(process.env.DEMO_RATE_LIMIT ?? 12),
    /** Public by design: drafting only, so a stranger can start the product path from the site. */
    public: process.env.API_TOKEN_PUBLIC ?? null,
    publicRateLimit: Number(process.env.PUBLIC_RATE_LIMIT ?? 6),
  },
  dataDir: process.env.DATA_DIR ? fromRoot(process.env.DATA_DIR) : join(root, "data"),
  databaseUrl: process.env.DATABASE_URL ?? null,
  arc: {
    rpc: ARC_CHAIN.rpc,
    chainId: ARC_CHAIN.id,
    usdc: ARC_CHAIN.usdc as `0x${string}`,
    /** Arc's mempool rejects anything under 20 Gwei; 30 Gwei keeps headroom. */
    maxFeePerGas: 30_000_000_000n,
  },
  sui: {
    network: "testnet",
    rpc: process.env.SUI_RPC ?? "https://fullnode.testnet.sui.io:443",
    packageId: process.env.SEAL_PACKAGE_ID ?? "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
  },
  walrus: {
    aggregator: process.env.WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space",
    relay: process.env.WALRUS_RELAY ?? "https://upload-relay.testnet.walrus.space",
    epochs: RETENTION.maxTermEpochs,
  },
  limits: RETENTION,
  /**
   * Trust anchors for sourced clauses: producer id (`github:owner/repo`) → HMAC secret. A producer
   * with no entry here cannot satisfy a sourced clause, because an unverified event is not evidence.
   * Parsed from `POLICY_PRODUCER_SECRETS` as JSON; malformed JSON is an empty map, never a crash.
   */
  producerSecrets: ((): Record<string, string> => {
    const raw = process.env.POLICY_PRODUCER_SECRETS;
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(parsed)
          .filter(([, value]) => typeof value === "string")
          .map(([key, value]) => [key, value as string]),
      );
    } catch {
      return {};
    }
  })(),
} as const;

export type Config = typeof config;
