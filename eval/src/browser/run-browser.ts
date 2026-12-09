/**
 * Runs the browser criteria — E1 (full cycle through the published console), E2 (every simulated
 * surface labelled, on a mock-mode build) and E5 (evidence risk visible and matching the chain) —
 * and writes one JSON document the runner reads. Screenshots land beside it.
 *
 *   tsx src/browser/run-browser.ts --out <artifacts> --json <file> [--only e1|e2|e5]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadContext } from "../context.ts";
import { formatEther } from "viem";
import { servePublishedBundle } from "./mirror.ts";
import { runCycle, type CycleResult } from "./cycle.ts";
import { runSimulatedMarking, type SimulatedResult } from "./simulated.ts";
import { runEvidenceVisibility, type EvidenceResult } from "./evidence.ts";

const args = process.argv.slice(2);
const arg = (name: string, fallback = "") => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};

const out = arg("out", join(process.cwd(), "artifacts"));
const jsonPath = arg("json", join(out, "browser.json"));
const only = arg("only", "").split(",").filter(Boolean);
mkdirSync(out, { recursive: true });

const ctx = loadContext(process.cwd(), { skipE2e: false, skipBrowser: false });
const d = ctx.deployment;

export interface BrowserReport {
  generatedAt: string;
  bundle: { path: string; sha256: string; publishedSha256: string; identical: boolean; servedSite: string };
  cycle: CycleResult | null;
  simulated: SimulatedResult | null;
  evidence: EvidenceResult | null;
  e5Target: { agreementId: string; stage: number; source: string } | null;
  error?: string;
}

const report: BrowserReport = {
  generatedAt: new Date().toISOString(),
  bundle: { path: "", sha256: "", publishedSha256: "", identical: false, servedSite: d.site },
  cycle: null,
  simulated: null,
  evidence: null,
  e5Target: null,
};

const wanted = (id: string) => only.length === 0 || only.includes(id);

try {
  if (wanted("e1") || wanted("e5")) {
    const mirror = await servePublishedBundle({
      site: d.site,
      apiBase: d.apiBase,
      tokens: {
        publicToken: d.tokens.public,
        demoToken: d.tokens.demo,
        demoAgreementId: d.tokens.demoAgreementId,
        partyToken: d.tokens.party,
        verifierToken: d.tokens.verifier,
      },
    });
    report.bundle = { path: mirror.bundle, sha256: mirror.bundleSha256, publishedSha256: mirror.publishedSha256, identical: mirror.bundleSha256 === mirror.publishedSha256, servedSite: d.site };
    try {
      if (wanted("e1")) {
        console.error(`[browser] E1 against ${d.site} as ${mirror.bundle} (${mirror.bundleSha256.slice(0, 12)})`);
        report.cycle = await runCycle(ctx, out, {
          url: mirror.url,
          bundle: {
            path: mirror.bundle,
            localSha256: mirror.bundleSha256,
            publishedSha256: mirror.publishedSha256,
            identical: mirror.bundleSha256 === mirror.publishedSha256,
            configKeys: mirror.configKeys,
          },
        });
        console.error(`[browser] E1 ${report.cycle.ok ? "pass" : "fail"}: ${report.cycle.error ?? "cycle complete"}`);
      }
    } finally {
      await mirror.close();
    }
  }

  if (wanted("e2")) {
    console.error("[browser] E2: building the mock-mode console");
    report.simulated = await runSimulatedMarking(ctx, out);
    console.error(`[browser] E2 ${report.simulated.ok ? "pass" : "fail"}: ${report.simulated.error ?? `${report.simulated.surfaces.filter((s) => s.ok).length}/${report.simulated.surfaces.length} surfaces labelled`}`);
  }

  if (wanted("e5")) {
    // Prefer the stage this run just produced evidence on; otherwise the deployment's demo stage.
    const fromCycle = report.cycle && report.cycle.chain.evidenceHash && !/^0x0{64}$/.test(report.cycle.chain.evidenceHash) ? report.cycle.agreementId : "";
    const agreementId = fromCycle || d.tokens.demoAgreementId || d.sandbox;
    report.e5Target = { agreementId, stage: 0, source: fromCycle ? "the stage E1 submitted evidence on" : "the deployment's demo agreement" };
    console.error(`[browser] E5 on ${agreementId} stage 0 (${report.e5Target.source})`);
    report.evidence = await runEvidenceVisibility(ctx, out, { url: d.site, agreementId, stage: 0 });
    console.error(`[browser] E5 ${report.evidence.ok ? "pass" : "fail"}`);
  }
} catch (error) {
  report.error = (error as Error).message;
  console.error(`[browser] fatal: ${report.error}`);
}

writeFileSync(jsonPath, JSON.stringify(report, null, 1));
const payer = ctx.actors ? formatEther(await ctx.arc.getBalance({ address: ctx.actors.payer.address }).catch(() => 0n)) : "(no keys)";
console.log(
  JSON.stringify({
    e1: report.cycle?.ok ?? null,
    e2: report.simulated?.ok ?? null,
    e5: report.evidence?.ok ?? null,
    bundle: report.bundle.sha256.slice(0, 12),
    payerAfter: payer,
    json: jsonPath,
  }),
);
