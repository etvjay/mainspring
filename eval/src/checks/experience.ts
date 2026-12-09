/**
 * Experience group — can a judge understand it in 90 seconds? The browser checks drive the
 * deployed console over the real network with its shipped runtime-config, using Chromium.
 *
 * E1, E2 and E5 are settled by the browser suite in src/browser: E1 completes the whole cycle with
 * an injected EIP-1193 wallet and the demo keys, E2 walks a mock-mode build looking for simulated
 * data that is presented as live, and E5 compares the stage page's evidence card with `stages()`.
 */
import { join } from "node:path";
import type { CriterionResult } from "../types.ts";
import type { Context } from "../context.ts";
import { existsSync, readFileSync } from "node:fs";
import { excerpt, run, short } from "../util.ts";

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
const BROWSER_SUITE = join(import.meta.dirname, "..", "browser", "run-browser.ts");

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

interface BrowserReport {
  generatedAt: string;
  bundle: { path: string; sha256: string; publishedSha256: string; identical: boolean; servedSite: string };
  cycle: null | {
    ok: boolean;
    agreementId: string;
    title: string;
    error?: string;
    steps: Array<{ step: string; ok: boolean; detail: string; screenshot?: string }>;
    transactions: Record<string, string>;
    walletMethods: string[];
    chain: { payerBefore: string; payerAfter: string; payeeBefore: string; payeeAfter: string; stageStates: number[]; evidenceHash: string; evidenceExpiresAt: number; pendingAfter: string; receipt: { eventId: string; tx: string; action: number } | null };
    ui: { receiptVisible: boolean; paymentTx: string };
  };
  simulated: null | {
    ok: boolean;
    error?: string;
    build: { outDir: string; bundle: string; bundleSha256: string; env: string; exitCode: number };
    surfaces: Array<{ surface: string; path: string; ok: boolean; marker: string; markerElement: string; sampleValue: string; screenshot?: string }>;
  };
  evidence: null | {
    ok: boolean;
    error?: string;
    agreementId: string;
    stage: number;
    chain: { state: number; evidenceHash: string; evidenceExpiresAt: string; expiryAsDateIfMs: string };
    index: { blobId: string; evidenceHash: string; endEpoch: number; evidenceExpiresAt: string };
    ui: { blobIdVisible: boolean; epochLine: string; countdown: string; blobIdOnScreen: string; expiryLine: string };
    comparison: { blobMatchesIndex: boolean; commitmentMatchesChain: boolean; expiryMatchesChain: boolean; deltaDays: number | null };
    screenshot?: string;
  };
  e5Target: { agreementId: string; stage: number; source: string } | null;
  error?: string;
}

export async function experienceChecks(ctx: Context): Promise<CriterionResult[]> {
  const results: CriterionResult[] = [];
  const site = await liveSiteConfig(ctx);
  const base = (id: string, text: string, check: string): CriterionResult => ({ id, group: "experience" as const, text, check, auto: true, verdict: "blocked", durationMs: 0, evidence: [] });
  const artifacts = join(ctx.evalDir, "artifacts");

  // The browser suite runs once and settles E1, E2 and E5 from one JSON document.
  let browser: BrowserReport | null = null;
  let browserCommand = "";
  let browserFailure = "";
  if (!ctx.flags.skipBrowser) {
    const jsonPath = join(ctx.paths.runs, "browser.json");
    browserCommand = `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json ${jsonPath.replace(ctx.evalDir, "eval")}`;
    const res = await run("pnpm", ["exec", "tsx", BROWSER_SUITE, "--out", artifacts, "--json", jsonPath], { cwd: ctx.evalDir, timeoutMs: 1_800_000 });
    if (existsSync(jsonPath)) {
      browser = JSON.parse(readFileSync(jsonPath, "utf8")) as BrowserReport;
    } else {
      browserFailure = excerpt(`${res.stdout}\n${res.stderr}`, 1200);
    }
  }

  const bundleLine = (report: BrowserReport | null) =>
    report
      ? `bundle ${report.bundle.path} sha256 ${report.bundle.sha256}${report.bundle.identical ? " (identical to a second download of the served build)" : ` vs served ${report.bundle.publishedSha256} — THE PUBLISHED BUNDLE CHANGED DURING THE RUN`} site ${report.bundle.servedSite}`
      : `site runtime-config read ${site.fetchedAt}: bundle=${site.bundle || "(unknown)"} apiBase=${site.config?.apiBase ?? "(unreachable)"}`;

  // E1 — one continuous browser session through the whole cycle.
  results.push(
    await time(async () => {
      const r = base("E1", "Three judge-facing flows complete without a dead end", "playwright: book -> stage -> verify");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = browserCommand;
      r.evidence.push(bundleLine(browser));
      if (browser?.cycle) {
        const cycle = browser.cycle;
        r.evidence.push(`payer held ${cycle.chain.payerBefore} USDC before the run and ${cycle.chain.payerAfter} USDC after; payee ${cycle.chain.payeeBefore} -> ${cycle.chain.payeeAfter}`);
        for (const step of cycle.steps) r.evidence.push(`${step.ok ? "ok" : "FAILED"} · ${step.step} · ${step.detail}${step.screenshot ? ` [${step.screenshot.replace(`${ctx.evalDir}/`, "eval/")}]` : ""}`);
        const tx = Object.entries(cycle.transactions).filter(([, hash]) => hash);
        if (tx.length) r.evidence.push(`transactions: ${tx.map(([name, hash]) => `${name} ${hash}`).join(", ")}`);
        r.evidence.push(`wallet methods the console actually asked for: ${cycle.walletMethods.join(", ") || "(none)"}`);
        if (cycle.chain.receipt) r.evidence.push(`ExecutionReceipt for eventId ${cycle.chain.receipt.eventId} in tx ${cycle.chain.receipt.tx} (action ${cycle.chain.receipt.action}); stage states ${cycle.chain.stageStates.join(",")}`);
        r.observed = `one browser session, ${cycle.steps.filter((s) => s.ok).length}/${cycle.steps.length} steps; stage reached ${cycle.chain.stageStates.map((s) => ["NONE", "LOCKED", "OPEN", "SUBMITTED", "SETTLED", "REJECTED"][s] ?? s).join(",") || "(none)"}`;
        if (cycle.ok) return { ...r, verdict: "pass" as const };
        const failed = [...cycle.steps].reverse().find((step) => !step.ok);
        return { ...r, verdict: "fail" as const, reason: `${failed?.step ?? "cycle"}: ${failed?.detail ?? cycle.error ?? "did not complete"}` };
      }
      if (browser && !browser.bundle.identical) {
        return { ...r, verdict: "blocked" as const, reason: `the published bundle changed during the run (${browser.bundle.sha256} vs ${browser.bundle.publishedSha256}); refusing to score a build nobody intended` };
      }
      return { ...r, verdict: "blocked" as const, reason: `the browser suite did not produce a result: ${browser?.error ?? browserFailure ?? "unknown"}` };
    }),
  );

  // E2 — every simulated surface is labelled.
  results.push(
    await time(async () => {
      const r = base("E2", "Every simulated surface is labelled simulated", "manual + string audit");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = browserCommand;
      const simulated = browser?.simulated;
      if (!simulated) return { ...r, verdict: "blocked" as const, reason: `the mock-mode build did not run: ${browser?.error ?? browserFailure ?? "unknown"}` };
      r.evidence.push(`mock build: ${simulated.build.env}; ${simulated.build.bundle} sha256 ${simulated.build.bundleSha256}; exit ${simulated.build.exitCode}`);
      for (const surface of simulated.surfaces) {
        r.evidence.push(`${surface.ok ? "labelled" : "NOT LABELLED"} · ${surface.surface} (${surface.path}) · sample value "${surface.sampleValue}" · marker ${surface.markerElement || "(none)"}: "${surface.marker || "(none)"}"`);
      }
      r.observed = `${simulated.surfaces.filter((s) => s.ok).length}/${simulated.surfaces.length} simulated surfaces carry a visible sample-data marker`;
      if (simulated.ok) return { ...r, verdict: "pass" as const };
      if (simulated.error) return { ...r, verdict: "blocked" as const, reason: simulated.error };
      const unlabelled = simulated.surfaces.filter((s) => !s.ok);
      return { ...r, verdict: "fail" as const, reason: unlabelled.map((s) => `${s.surface} (${s.path}) ${s.marker ? "renders no sample value" : "presents sample data without saying so"}`).join("; ") };
    }),
  );

  // E5 — evidence risk is visible and matches the chain.
  results.push(
    await time(async () => {
      const r = base("E5", "Evidence risk is visible: blobId, expiry, countdown", "string audit on stage view");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = browserCommand;
      const evidence = browser?.evidence;
      if (!evidence) return { ...r, verdict: "blocked" as const, reason: `the evidence walk did not run: ${browser?.error ?? browserFailure ?? "unknown"}` };
      r.evidence.push(`stage under test: agreement ${evidence.agreementId} stage ${evidence.stage} (${browser?.e5Target?.source ?? "chosen by the runner"})`);
      r.evidence.push(`chain stages(${short(evidence.agreementId, 8)}, ${evidence.stage}) -> state ${evidence.chain.state}, evidenceHash ${evidence.chain.evidenceHash}, evidenceExpiresAt ${evidence.chain.evidenceExpiresAt} (= ${evidence.chain.expiryAsDateIfMs} read as a timestamp)`);
      r.evidence.push(`index for the same stage: blobId ${evidence.index.blobId}, evidenceHash ${evidence.index.evidenceHash}, endEpoch ${evidence.index.endEpoch}`);
      r.evidence.push(`on screen: blobId ${evidence.ui.blobIdVisible ? "visible" : "MISSING"} "${evidence.ui.blobIdOnScreen}"; "${evidence.ui.epochLine || "(no epoch line)"}"; countdown "${evidence.ui.countdown || "(none)"}"${evidence.screenshot ? ` [${evidence.screenshot.replace(`${ctx.evalDir}/`, "eval/")}]` : ""}`);
      r.evidence.push(
        `comparisons: blobId matches index ${evidence.comparison.blobMatchesIndex}; index commitment matches chain ${evidence.comparison.commitmentMatchesChain}; displayed expiry vs chain ${evidence.comparison.expiryMatchesChain ? "agree" : `disagree by ${evidence.comparison.deltaDays} days`}`,
      );
      r.observed = `blobId ${evidence.ui.blobIdVisible ? "shown" : "absent"}, expiry "${evidence.ui.epochLine || evidence.ui.expiryLine || "(none)"}", countdown "${evidence.ui.countdown || "(none)"}"`;
      if (evidence.ok) return { ...r, verdict: "pass" as const };
      if (evidence.error) return { ...r, verdict: "blocked" as const, reason: evidence.error };
      const problems: string[] = [];
      if (!evidence.ui.blobIdVisible) problems.push("the blobId is not on the stage page");
      else if (!evidence.comparison.blobMatchesIndex) problems.push(`the blobId on screen (${evidence.ui.blobIdOnScreen}) is not the one the index holds (${evidence.index.blobId})`);
      if (!evidence.comparison.commitmentMatchesChain) problems.push("the indexed commitment is not the hash the registry stores");
      if (!evidence.ui.countdown) problems.push("no countdown is rendered");
      if (!evidence.comparison.expiryMatchesChain)
        problems.push(`the displayed expiry disagrees with stages().evidenceExpiresAt by ${evidence.comparison.deltaDays} days (chain ${evidence.chain.evidenceExpiresAt} = ${evidence.chain.expiryAsDateIfMs}; page shows "${evidence.ui.epochLine}" / "${evidence.ui.countdown}")`);
      return { ...r, verdict: "fail" as const, reason: problems.join("; ") };
    }),
  );

  // E3 — axe.
  results.push(
    await time(async () => {
      const r = base("E3", "Accessibility passes automated checks", "axe on all routes, no critical violations");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      const res = await run("pnpm", ["exec", "tsx", BROWSER_SCRIPT, "--mode", "a11y", "--base", ctx.deployment.site, "--sandbox", ctx.deployment.tokens.demoAgreementId, "--out", join(ctx.paths.runs, "browser")], {
        cwd: ctx.evalDir,
        timeoutMs: 900_000,
      });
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
      const res = await run("pnpm", ["exec", "tsx", BROWSER_SCRIPT, "--mode", "viewport", "--base", ctx.deployment.site, "--sandbox", ctx.deployment.tokens.demoAgreementId, "--out", join(ctx.paths.runs, "browser")], {
        cwd: ctx.evalDir,
        timeoutMs: 900_000,
      });
      r.command = "pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>";
      r.evidence.push(`site runtime-config read ${site.fetchedAt}: bundle=${site.bundle || "(unknown)"} apiBase=${site.config?.apiBase ?? "(unreachable)"} sandbox=${site.sandbox}`);
      const out = parseJson(res.stdout);
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 1600));
      if (!out) return { ...r, verdict: "blocked" as const, reason: `browser run failed (exit ${res.code})` };
      const pages = out.pages as Array<{ route: string; width: number; overflowPx: number }>;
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
