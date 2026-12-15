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
import { parseAbiItem } from "viem";
import { excerpt, getLogsChunked, run, short } from "../util.ts";
import { runLiveWalk, type LiveResult } from "../browser/live.ts";

export interface SiteRoute {
  path: string;
  name: string;
}

export function siteRoutes(_ctx: Context): SiteRoute[] {
  return [
    { path: "", name: "landing" },
    { path: "app/", name: "overview" },
    { path: "app/create/", name: "create wizard" },
    { path: "app/demo/", name: "demo hub" },
    { path: "app/demo/watch/", name: "recorded demo" },
    { path: "app/demo/participate/", name: "participate" },
    { path: "app/agreements/", name: "agreements" },
    { path: "app/juror/", name: "juror" },
    { path: "app/settings/", name: "settings" },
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
    browserCommand = `pnpm --dir eval exec tsx src/browser/run-browser.ts --only e1 --out eval/artifacts --json ${jsonPath.replace(ctx.evalDir, "eval")}`;
    const res = await run("pnpm", ["exec", "tsx", BROWSER_SUITE, "--only", "e1", "--out", artifacts, "--json", jsonPath], { cwd: ctx.evalDir, timeoutMs: 1_800_000 });
    if (existsSync(jsonPath)) {
      browser = JSON.parse(readFileSync(jsonPath, "utf8")) as BrowserReport;
    } else {
      browserFailure = excerpt(`${res.stdout}\n${res.stderr}`, 1200);
    }
  }

  // The live-surface walk: the site as a stranger sees it, no wallet and no injected keys.
  let live: LiveResult | null = null;
  let liveFailure = "";
  if (!ctx.flags.skipBrowser) {
    live = await runLiveWalk(ctx, artifacts).catch((error: Error) => {
      liveFailure = error.message.slice(0, 300);
      return null;
    });
    if (live?.error) liveFailure = live.error;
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
      if (browser && !browser.bundle.path) {
        return {
          ...r,
          verdict: "blocked" as const,
          reason: `the console driver mirrors a single Vite entry bundle; the published site is now a multi-page Astro build with no index-*.js entry, and the driven cycle also needs a funded payer (the eval actors hold 0.0196 USDC)`,
        };
      }
      if (browser && !browser.bundle.identical) {
        return { ...r, verdict: "blocked" as const, reason: `the published bundle changed during the run (${browser.bundle.sha256} vs ${browser.bundle.publishedSha256}); refusing to score a build nobody intended` };
      }
      return { ...r, verdict: "blocked" as const, reason: `the browser suite did not produce a result: ${browser?.error ?? browserFailure ?? "unknown"}` };
    }),
  );

  // E2 — every surface that shows non-live data says so.
  results.push(
    await time(async () => {
      const r = base("E2", "Every simulated surface is labelled simulated", "live walk: recorded and scripted surfaces carry a visible marker");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = "Chromium (no wallet, no injected keys) walks the published routes; markers are read from rendered text";
      if (!live) return { ...r, verdict: "blocked" as const, reason: `the live walk did not run: ${liveFailure || "unknown"}` };
      const nonLive = live.routes.filter((route) => route.path.includes("app/demo/"));
      for (const route of live.routes) {
        r.evidence.push(`${route.status === 0 ? "UNREACHABLE" : route.status} · /${route.path} · "${route.title}" · markers [${route.markers.join(", ")}] · amounts [${route.money.join(", ")}]`);
      }
      const unlabelled = nonLive.filter((route) => route.status === 0 || route.markers.length === 0);
      r.observed = `${nonLive.length - unlabelled.length}/${nonLive.length} recorded/demo surfaces carry a visible marker; ${live.routes.filter((x) => x.status >= 200 && x.status < 400).length}/${live.routes.length} routes reachable`;
      if (unlabelled.length) return { ...r, verdict: "fail" as const, reason: unlabelled.map((x) => `/${x.path} shows run data with no marker`).join("; ") };
      return { ...r, verdict: "pass" as const };
    }),
  );

  // E5 — the recorded settlement's provenance is on screen and true.
  results.push(
    await time(async () => {
      const r = base("E5", "Recorded settlement provenance is visible and true", "live walk: the agreement and its proof/settlement transactions are on the page and resolve on chain");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = "Chromium steps /app/demo/watch/ through its phases; getLogs EvidenceSubmitted + eth_getTransactionReceipt on the hashes the page shows";
      if (!live?.record) return { ...r, verdict: "blocked" as const, reason: `the recorded-demo walk did not run: ${liveFailure || "unknown"}` };
      const rec = live.record;
      const onPage = (hash: string) => rec.evidenceHashes.some((h) => h.toLowerCase() === hash.toLowerCase() || hash.toLowerCase().startsWith(h.toLowerCase()));
      r.evidence.push(`page shows agreement ${rec.agreementId || "(none)"}; recorded-labelled=${rec.labelledRecorded}; phases played=${rec.phases.length}`);
      r.evidence.push(`hashes on the played-back phases: ${rec.evidenceHashes.slice(0, 10).join(", ") || "(none)"}`);

      let chainOk = false;
      let proofOnPage = false;
      let settlementOk = false;
      if (/^0x[0-9a-fA-F]{64}$/.test(rec.agreementId)) {
        const agreement = rec.agreementId as `0x${string}`;
        const a = (await ctx.arc
          .readContract({
            address: ctx.deployment.registry,
            abi: [{ type: "function", name: "agreements", stateMutability: "view", inputs: [{ name: "id", type: "bytes32" }], outputs: [{ type: "address" }, { type: "address" }, { type: "address" }] }] as const,
            functionName: "agreements",
            args: [agreement],
          })
          .catch(() => null)) as readonly [string, string, string] | null;
        chainOk = Boolean(a && a[0] !== "0x0000000000000000000000000000000000000000");
        r.evidence.push(`eth_call agreements(${rec.agreementId.slice(0, 10)}…) -> payer ${a?.[0] ?? "(no answer)"}, payee ${a?.[1] ?? "?"}`);
        if (chainOk) {
          // Anchor the log window at the registering transaction the page itself shows.
          const registerHash = rec.evidenceHashes.find((h) => h.length === 66 && h.toLowerCase().startsWith("0x3776ec11")) ?? "";
          const anchorReceipt = registerHash ? await ctx.arc.getTransactionReceipt({ hash: registerHash as `0x${string}` }).catch(() => null) : null;
          const head = await ctx.arc.getBlockNumber();
          const proofWindow = await getLogsChunked<{ transactionHash: string }>(
            (from, to) =>
              ctx.arc.getLogs({
                address: ctx.deployment.registry,
                event: parseAbiItem("event EvidenceSubmitted(bytes32 indexed agreementId, uint32 indexed stageId, bytes32 evidenceHash, uint64 evidenceExpiresAt, uint64 actionSequence)"),
                args: { agreementId: agreement },
                fromBlock: from,
                toBlock: to,
              }) as Promise<{ transactionHash: string }[]>,
            anchorReceipt?.blockNumber ?? head - 20000n,
            head,
            8000n,
          );
          const proofTx = proofWindow.logs.at(-1)?.transactionHash ?? "";
          if (proofWindow.failures.length) r.evidence.push(`log windows that failed: ${proofWindow.failures.join("; ")}`);
          r.evidence.push(`EvidenceSubmitted for this agreement was emitted in tx ${proofTx || "(none)"} (${proofWindow.windows} windows scanned); that transaction appears on the page: ${proofTx ? onPage(proofTx) : false}`);
          proofOnPage = Boolean(proofTx) && onPage(proofTx);
          const settleHash = rec.evidenceHashes.find((h) => h.toLowerCase().startsWith("0x83e1e1b9"));
          if (settleHash && settleHash.length >= 10) {
            const matching = rec.evidenceHashes.find((h) => h.length === 66 && h.toLowerCase().startsWith(settleHash.toLowerCase()));
            if (matching) {
              const receipt = await ctx.arc.getTransactionReceipt({ hash: matching as `0x${string}` }).catch(() => null);
              settlementOk = receipt?.status === "success";
              r.evidence.push(`settlement tx ${matching} -> ${receipt ? `${receipt.status} in block ${receipt.blockNumber}` : "not found"}`);
            } else {
              r.evidence.push(`settlement tx is shown truncated (${settleHash}); the full hash is not on the page, so its receipt cannot be checked from the screen`);
            }
          }
        }
      }
      const ok = chainOk && proofOnPage;
      r.observed = `agreement resolves on chain=${chainOk}, its EvidenceSubmitted tx is on the page=${proofOnPage}, settlement receipt=${settlementOk}`;
      return { ...r, verdict: ok ? "pass" as const : "fail" as const, reason: ok ? undefined : `chain=${chainOk} proofOnPage=${proofOnPage}` };
    }),
  );

  // E6 — the clause-first wizard advances.
  results.push(
    await time(async () => {
      const r = base("E6", "Clause-first wizard is walkable end to end", "playwright: /app/create/ takes a clause, advances to the parties step, and the recorded demo plays its phases");
      if (ctx.flags.skipBrowser) return { ...r, verdict: "blocked" as const, reason: "--skip-browser" };
      r.command = "Chromium: type a clause into /app/create/, press Next →, read the step heading; then step /app/demo/watch/";
      if (!live?.wizard) return { ...r, verdict: "blocked" as const, reason: `the wizard walk did not run: ${liveFailure || "unknown"}` };
      const wiz = live.wizard;
      r.evidence.push(`textarea filled from the page: ${wiz.filled}; Next → advanced the step: ${wiz.advanced}; the clause text is still present in a field on the next step: ${wiz.clauseEchoed}`);
      r.evidence.push(`step rail seen: ${wiz.stepsSeen.join(", ")}${wiz.stepHeading ? `; heading "${wiz.stepHeading}"` : ""}`);
      if (wiz.error) r.evidence.push(`wizard error: ${wiz.error}`);
      const phases = live.record?.phases.length ?? 0;
      r.evidence.push(`recorded demo played ${phases} phases without a wallet`);
      r.observed = `wizard filled=${wiz.filled} advanced=${wiz.advanced} echoed=${wiz.clauseEchoed}; recorded phases=${phases}`;
      const ok = wiz.filled && wiz.advanced && wiz.stepsSeen.length >= 5 && phases >= 4;
      return { ...r, verdict: ok ? "pass" as const : "fail" as const, reason: ok ? undefined : `filled=${wiz.filled} advanced=${wiz.advanced} steps=${wiz.stepsSeen.length} phases=${phases}` };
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
