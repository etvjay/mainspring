/**
 * Everything the checks share: where the deployment is, how to reach it, and the disposable
 * keys for a live end-to-end run. Every value is read from the handoff file the Captain owns,
 * never from a fixture baked into this repo, so the harness scores the deployment it is pointed at.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createPublicClient, http, type PublicClient, type WalletClient, createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const HOME = homedir();
/** The deployment this tree builds, committed beside the harness. Public facts only. */
const DEFAULT_HANDOFF = join(import.meta.dirname, "..", "handoff.live.json");
/** Tokens and keys are never committed; the Captain's drive handoff supplies them when present. */
const CREDENTIAL_HANDOFF = join(HOME, ".capy/drive/captain-captain/handoffs/chain.json");
const DEFAULT_KEYS = join(HOME, ".capy/drive/captain-captain/handoffs/demo-keys.json");

export interface Deployment {
  chainId: number;
  rpc: string;
  ws: string;
  registry: `0x${string}`;
  domainSeparator: string;
  usdc: `0x${string}`;
  apiBase: string;
  /** Agreement the product path runs on: a fresh one seeded for this run when provided. */
  sandbox: `0x${string}`;
  site: string;
  explorer: string;
  tokens: { party: string; verifier: string; demo: string; public: string; demoAgreementId: string };
  wallets: Record<string, `0x${string}`>;
}

export interface Actors {
  payer: { address: `0x${string}`; key: `0x${string}` };
  payee: { address: `0x${string}`; key: `0x${string}` };
  verifier: { address: `0x${string}`; key: `0x${string}` };
}

export interface Context {
  /** Repository root (the clone being evaluated). */
  root: string;
  /** This harness's own directory (always <root>/eval). */
  evalDir: string;
  deployment: Deployment;
  actors: Actors | null;
  keysSource: string | null;
  arc: PublicClient;
  flags: { skipE2e: boolean; skipBrowser: boolean };
  paths: { reportJson: string; reportMd: string; runs: string; clean: string };
}

function readJson<T>(path: string, label: string): T {
  if (!existsSync(path)) throw new Error(`${label} not found at ${path}`);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function loadContext(evalDir: string, flags: Context["flags"]): Context {
  const root = dirname(evalDir);
  const handoffPath = resolve(process.env.EVAL_HANDOFF ?? DEFAULT_HANDOFF);
  const credentials = !process.env.EVAL_HANDOFF && existsSync(CREDENTIAL_HANDOFF) ? readJson<Record<string, unknown>>(CREDENTIAL_HANDOFF, "credential handoff") : null;
  const tokenFrom = (key: "partyToken" | "verifierToken" | "demoToken" | "publicToken"): string => {
    const typed = credentials as { api?: { auth?: Record<string, string> } } | null;
    return process.env[`EVAL_${key.replace(/Token$/, "").toUpperCase()}_TOKEN`] ?? typed?.api?.auth?.[key] ?? "";
  };
  const handoff = readJson<{
    chain: { chainId: number; rpc: string; ws: string; explorer: string; usdc: `0x${string}` };
    registry: { address: `0x${string}` };
    eip712: { domainSeparator: string };
    api: { baseUrl: string; auth: { partyToken: string; verifierToken: string; demoToken: string; demoScope: { agreementId: string } } };
    wallets: Record<string, `0x${string}`>;
  }>(handoffPath, "deployment handoff (set EVAL_HANDOFF)");

  const site = process.env.EVAL_SITE ?? "https://etvjay.github.io/mainspring/";
  const deployment: Deployment = {
    chainId: handoff.chain.chainId,
    rpc: process.env.EVAL_ARC_RPC ?? handoff.chain.rpc,
    ws: process.env.EVAL_ARC_WS ?? handoff.chain.ws,
    registry: handoff.registry.address,
    domainSeparator: handoff.eip712.domainSeparator,
    usdc: handoff.chain.usdc,
    apiBase: (process.env.EVAL_API ?? handoff.api.baseUrl).replace(/\/$/, ""),
    site: site.endsWith("/") ? site : `${site}/`,
    sandbox: (process.env.EVAL_SANDBOX_AGREEMENT ?? handoff.api.auth.demoScope?.agreementId ?? "0x") as `0x${string}`,
    explorer: handoff.chain.explorer,
    tokens: {
      party: handoff.api.auth.partyToken || tokenFrom("partyToken"),
      verifier: handoff.api.auth.verifierToken || tokenFrom("verifierToken"),
      demo: handoff.api.auth.demoToken || tokenFrom("demoToken"),
      public: (handoff.api.auth as { publicToken?: string }).publicToken || tokenFrom("publicToken"),
      demoAgreementId: handoff.api.auth.demoScope?.agreementId ?? "",
    },
    wallets: handoff.wallets,
  };

  let actors: Actors | null = null;
  const keysPath = resolve(process.env.EVAL_KEYS ?? DEFAULT_KEYS);
  if (!flags.skipE2e && existsSync(keysPath)) {
    const keys = readJson<{ actors: Record<"payer" | "payee" | "verifier", { address: `0x${string}`; privateKey: `0x${string}` }> }>(
      keysPath,
      "e2e key file (set EVAL_KEYS)",
    );
    actors = {
      payer: { address: keys.actors.payer.address, key: keys.actors.payer.privateKey },
      payee: { address: keys.actors.payee.address, key: keys.actors.payee.privateKey },
      verifier: { address: keys.actors.verifier.address, key: keys.actors.verifier.privateKey },
    };
  }

  const arc = createPublicClient({
    chain: {
      id: deployment.chainId,
      name: "Arc",
      nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
      rpcUrls: { default: { http: [deployment.rpc] } },
    },
    transport: http(deployment.rpc, { timeout: 30_000 }),
  }) as PublicClient;

  return {
    root,
    evalDir,
    deployment,
    actors,
    keysSource: actors ? keysPath : null,
    arc,
    flags: { skipE2e: flags.skipE2e, skipBrowser: flags.skipBrowser },
    paths: {
      reportJson: join(evalDir, "report.json"),
      reportMd: join(evalDir, "report.md"),
      runs: join(evalDir, "runs"),
      clean: join(evalDir, "runs", "clean"),
    },
  };
}

export function walletFor(ctx: Context, actor: keyof Actors): WalletClient {
  if (!ctx.actors) throw new Error("no actor keys loaded");
  const account = privateKeyToAccount(ctx.actors[actor].key);
  return createWalletClient({ account, transport: http(ctx.deployment.rpc, { timeout: 60_000 }) });
}
