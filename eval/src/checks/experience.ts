/**
 * Experience group — can a judge understand it in 90 seconds? The browser checks drive the
 * deployed console over the real network with its shipped runtime-config, using Chromium.
 */
import { join } from "node:path";
import type { CriterionResult } from "../types.ts";
import type { Context } from "../context.ts";
import { readFileSync, rmSync } from "node:fs";
import { formatEther } from "viem";
import { excerpt, run } from "../util.ts";

export interface SiteRoute {
  path: string;
  name: string;
}

export function siteRoutes(ctx: Context): SiteRoute[] {
  const sandbox = ctx.deployment.tokens.demoAgreementId || "0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505";
  return [
    { path: "", name: "dashboard" },
    { path: "agreements/new", name: "new agreement" },
    { path: `agreements/${sandbox}`, name: "agreement" },
    { path: `agreements/${sandbox}/stages/0`, name: "stage" },
    { path: `agreements/${sandbox}/stages/0/evidence`, name: "evidence upload" },
    { path: `agreements/${sandbox}/stages/0/verify`, name: "verify" },
    { path: "chain", name: "chain state" },
    { path: "reviewers", name: "reviewers" },
  ];
}

const BROWSER_SCRIPT = join(import.meta.dirname, "..", "browser", "run-site.ts");

/**
 * A judge's stage page is only meaningful while a stage is actionable. The product-path agreement
 * is settled by the time the browser runs, so seed one more agreement and let the browser use it.
 * Costs 0.01 testnet USDC; skipped when --skip-e2e.
 */
async function browserSandbox(ctx: Context): Promise<{ id: string; note: string }> {
  if (ctx.flags.skipE2e) return { id: ctx.deployment.sandbox, note: "seed skipped (--skip-e2e)" };
  const res = await run("pnpm", ["exec", "tsx", join(ctx.evalDir, "src", "seed-sandbox.ts")], { cwd: ctx.evalDir, timeoutMs: 300_000 });
  const line = res.stdout.trim().split("\n").filter((l) => l.trim().startsWith("{")).join("");
  try {
    const parsed = JSON.parse(line) as { agreementId: string };
    return { id: parsed.agreementId, note: `seeded a fresh OPEN stage ${parsed.agreementId} for the browser flows` };
  } catch {
    return { id: ctx.deployment.sandbox, note: `seed failed (exit ${res.code}); browser used the handoff sandbox` };
  }
}

interface LiveSiteConfig {
  apiBase?: string;
  publicToken?: string;
  demoToken?: string;
  demoAgreementId?: string;
}

/**
 * Read the console's own runtime-config from the published URL at run time: routes, sandbox
 * agreement, API base and bundle hash all come from what is deployed, not from what we remember.
 */
async function liveSiteConfig(ctx: Context): Promise<{ config: LiveSiteConfig | null; sandbox: string; fetchedAt: string; bundle: string }> {
  const stamp = Date.now();
  let bundle = "";
  try {
    const html = await fetch(`${ctx.deployment.site}?eval=${stamp}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) }).then((r) => r.text());
    bundle = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? "";
  } catch {
    /* the bundle hash is evidence, not a precondition */
  }
  try {
    const res = await fetch(`${ctx.deployment.site}runtime-config.json?eval=${stamp}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const config = (await res.json()) as LiveSiteConfig;
    return { config, sandbox: config.demoAgreementId ?? ctx.deployment.sandbox, fetchedAt: new Date().toISOString(), bundle };
  } catch {
    return { config: null, sandbox: ctx.deployment.sandbox, fetchedAt: new Date().toISOString(), bundle };
  }
}

export async function experienceChecks(ctx: Context): Promise<CriterionResult[]> {
  const results: CriterionResult[] = [];
  const site = await liveSiteConfig(ctx);
  const seeded = await browserSandbox(ctx);
  const browserSandboxId = seeded.id;
  /** The console signs as this payer; an empty wallet would make a browser flow fail on gas, not on the product. */
  const payerBalance = async (): Promise<string> => {
    const payer = ctx.deployment.wallets.payer;
    if (!payer) return "(payer address unknown)";
    try {
      return `${payer} holds ${formatEther(await ctx.arc.getBalance({ address: payer }))} USDC at ${new Date().toISOString()}`;
    } catch (error) {
      return `(balance read failed: ${String(error).slice(0, 80)})`;
    }
  };
  const base = (id: string, text: string, check: string): CriterionResult => ({ id, group: "experience" as const, text, check, auto: true, verdict: "blocked", durationMs: 0, evidence: [] });

  const runBrowser = async (mode: "a11y" | "viewport" | "flows", extra: string[] = []) => {
    const res = await run("pnpm", ["exec", "tsx", BROWSER_SCRIPT, "--mode", mode, "--base", ctx.deployment.site, "--sandbox", ctx.deployment.tokens.demoAgreementId, "--out", join(ctx.paths.runs, "browser"), ...extra], {
      cwd: ctx.evalDir,
      timeoutMs: 900_000,
    });
    return res;
  };

  // E1 — three judge-facing flows.
  results.push(
    await time(async () => {
      const r = base("E1", "Three judge-facing flows complete without a dead end", "playwright: book -> stage -> verify");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      const res = await runBrowser("flows", ["--contractor", ctx.deployment.wallets.payee ?? "", "--verifier", ctx.deployment.wallets.verifier ?? ""]);
      r.command = "pnpm --dir eval exec tsx src/browser/run-site.ts --mode flows --base <published site>";
      r.evidence.push(`site runtime-config read ${site.fetchedAt}: bundle=${site.bundle || "(unknown)"} apiBase=${site.config?.apiBase ?? "(unreachable)"} sandbox=${site.sandbox} publicToken=${site.config?.publicToken ? "present" : "absent"}`);
      r.evidence.push(`payer for the browser flow: ${await payerBalance()}`);
      r.evidence.push(`browser sandbox: ${seeded.note}`);
      const out = parseJson(res.stdout);
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 1600));
      if (!out) return { ...r, verdict: "blocked" as const, reason: `browser run failed (exit ${res.code})` };
      const flows = out.flows as Array<{ name: string; ok: boolean; detail: string; screenshots: string[] }>;
      const ok = flows.every((f) => f.ok);
      r.observed = flows.map((f) => `${f.name}: ${f.ok ? "complete" : "blocked — " + f.detail}`).join("; ");
      return { ...r, verdict: ok ? ("pass" as const) : ("blocked" as const), reason: ok ? undefined : flows.filter((f) => !f.ok).map((f) => `${f.name}: ${f.detail}`).join("; ") };
    }),
  );

  // E3 — axe.
  results.push(
    await time(async () => {
      const r = base("E3", "Accessibility passes automated checks", "axe on all routes, no critical violations");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      const res = await runBrowser("a11y");
      r.command = "pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>";
      r.evidence.push(`site runtime-config read ${site.fetchedAt}: bundle=${site.bundle || "(unknown)"} apiBase=${site.config?.apiBase ?? "(unreachable)"} sandbox=${site.sandbox}`);
      const out = parseJson(res.stdout);
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 1800));
      if (!out) return { ...r, verdict: "blocked" as const, reason: `browser run failed (exit ${res.code})` };
      const pages = out.pages as Array<{ route: string; critical: number; serious: number; violations: Array<{ id: string; impact: string; nodes: number }> }>;
      const critical = pages.reduce((n, p) => n + p.critical, 0);
      r.observed = `${pages.length} routes scanned, ${critical} critical (${pages.reduce((n, p) => n + p.serious, 0)} serious) violations`;
      return { ...r, verdict: critical === 0 ? ("pass" as const) : ("fail" as const), reason: critical === 0 ? undefined : `${critical} critical violations: ${pages.flatMap((p) => p.violations.filter((v) => v.impact === "critical").map((v) => `${v.id}@${p.route}`)).join(", ")}` };
    }),
  );

  // E4 — 390px and 1440px.
  results.push(
    await time(async () => {
      const r = base("E4", "Usable at 390px and 1440px", "no horizontal overflow, screenshots at both");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      const res = await runBrowser("viewport");
      r.command = "pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>";
      r.evidence.push(`site runtime-config read ${site.fetchedAt}: bundle=${site.bundle || "(unknown)"} apiBase=${site.config?.apiBase ?? "(unreachable)"} sandbox=${site.sandbox}`);
      const out = parseJson(res.stdout);
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 1600));
      if (!out) return { ...r, verdict: "blocked" as const, reason: `browser run failed (exit ${res.code})` };
      const pages = out.pages as Array<{ route: string; width: number; overflowPx: number; screenshot: string }>;
      const overflowing = pages.filter((p) => p.overflowPx > 1);
      r.observed = `${pages.length} route/viewport pairs; ${overflowing.length} overflow`;
      return {
        ...r,
        verdict: overflowing.length === 0 ? ("pass" as const) : ("fail" as const),
        reason: overflowing.length === 0 ? undefined : overflowing.map((p) => `${p.route}@${p.width}px +${p.overflowPx}px`).join(", "),
      };
    }),
  );

  return results;

  async function time(fn: () => Promise<CriterionResult>): Promise<CriterionResult> {
    const t0 = Date.now();
    try {
      const result = await fn();
      return { ...result, durationMs: Date.now() - t0 };
    } catch (error) {
      return { ...base("?", "", ""), verdict: "blocked", durationMs: Date.now() - t0, evidence: [String(error)] };
    }
  }
}

function parseJson(text: string): Record<string, unknown> | null {
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"))
    .at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
}
