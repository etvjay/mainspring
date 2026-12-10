/**
 * Entry point. Loads the criteria, runs the live flow once, executes every group, writes
 * eval/report.json and eval/report.md, and prints a one-line summary.
 *
 *   pnpm eval                 full run
 *   pnpm eval --skip-e2e      no chain writes (protocol checks that need the flow become blocked)
 *   pnpm eval --skip-browser  no Chromium
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadContext } from "./context.ts";
import { runFlow, type Flow } from "./e2e.ts";
import { protocolChecks } from "./checks/protocol.ts";
import { securityChecks } from "./checks/security.ts";
import { experienceChecks } from "./checks/experience.ts";
import { reproducibilityChecks } from "./checks/reproducibility.ts";
import { needsHuman } from "./human.ts";
import { applyAdjudications, loadAdjudications } from "./adjudications.ts";
import { score, writeReports } from "./report.ts";
import type { Criterion, CriterionResult, Report } from "./types.ts";
import { run } from "./util.ts";

const args = process.argv.slice(2);
const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function main(): Promise<void> {
  const started = Date.now();
  const criteria = JSON.parse(readFileSync(join(root, "criteria.json"), "utf8")) as { criteria: Criterion[] };
  const ctx = loadContext(root, { skipE2e: args.includes("--skip-e2e"), skipBrowser: args.includes("--skip-browser") });
  console.error(`evaluating ${ctx.deployment.registry} on chain ${ctx.deployment.chainId} via ${ctx.deployment.apiBase}`);

  const emptyFlow: Flow = {
    ran: false,
    error: ctx.flags.skipE2e ? "--skip-e2e" : "not started",
    productPath: "not reached",
    sandboxSettled: false,
    sseSeen: [],
    writebackTimedOut: false,
    agreementId: "0x",
    title: "",
    policy: null,
    stages: [],
    upload: null,
    registerTx: "",
    escrowBalanceDelta: null,
    payerEscrowBefore: "0",
    payerEscrowAfter: "0",
    pendingAfterStage0: null,
    payeeNativeDeltaTxn1: null,
    receipts: [],
    idConformance: [],
    logLatencyMs: null,
    apiReceiptLatencyMs: null,
    writeback: null,
    negatives: [],
    typehash: { onchain: "", expected: "" },
    domainSeparator: { onchain: "", expected: "", derived: "" },
    sui: { lastCheckpoint: null, advancing: false },
    records: [],
    timings: {},
  };

  let flow = emptyFlow;
  if (!ctx.flags.skipE2e && ctx.actors) {
    console.error("running the live two-stage agreement on Arc testnet…");
    flow = await runFlow(ctx);
    console.error(flow.ran ? `live run ok: ${flow.agreementId} (${Math.round((flow.timings.totalMs ?? 0) / 1000)}s)` : `live run failed: ${flow.error}`);
  } else if (!ctx.flags.skipE2e) {
    flow = { ...emptyFlow, error: "no actor keys found (set EVAL_KEYS to a demo-keys.json with payer/payee/verifier private keys)" };
  }

  // Sequenced, not parallel. These three groups mutate the same `contracts/` directory: P18 runs
  // `forge test` there while S1's slither gate runs `forge clean` + `forge build` in the same place,
  // and the collision killed slither before it wrote its report — which scored as a static-analysis
  // failure that the contract code never had. Independent probes of one build must not fight over
  // its artifacts.
  const protocol = await protocolChecks({ ctx, flow });
  const security = await securityChecks(ctx);
  const reproducibility = await reproducibilityChecks(ctx);
  const experience = await experienceChecks(ctx);

  const results: CriterionResult[] = [...protocol, ...security, ...experience, ...reproducibility];
  // A criterion the browser suite now answers must not also appear as a needs-human row.
  const answered = new Set(results.map((r) => r.id));
  const human = needsHuman(criteria.criteria.filter((c) => !answered.has(c.id)), ctx, flow);
  const adjudicated = applyAdjudications(
    [...results, ...human],
    loadAdjudications(root),
  );
  if (adjudicated.applied.length) console.error(`adjudicated: ${adjudicated.applied.join(", ")}`);
  if (adjudicated.refused.length) console.error(`adjudication refused (not movable or no evidence): ${adjudicated.refused.join(", ")}`);
  const all = adjudicated.results.sort((a, b) => criteria.criteria.findIndex((c) => c.id === a.id) - criteria.criteria.findIndex((c) => c.id === b.id));

  // Fill text/check from the criteria file for any check that constructed its own row.
  const byId = new Map(criteria.criteria.map((c) => [c.id, c]));
  const normalized = all.map((result) => {
    const criterion = byId.get(result.id);
    return criterion ? { ...result, text: result.text || criterion.text, check: result.check || criterion.check, auto: criterion.auto } : result;
  });

  const { groups, overall, counts } = score(criteria.criteria, normalized);
  // The commit under test, not necessarily HEAD: when the harness itself carries unshipped fixes,
  // HEAD is the harness branch and naming it here would misattribute the score. EVAL_COMMIT states
  // the product commit explicitly; without it HEAD is the honest answer for an unmodified tree.
  const commitOverride = process.env.EVAL_COMMIT?.trim();
  const commit = commitOverride
    ? { ...(await run("git", ["rev-parse", "HEAD"], { cwd: ctx.root })), stdout: `${commitOverride}\n` }
    : await run("git", ["rev-parse", "HEAD"], { cwd: ctx.root });
  const subject = await run("git", ["log", "-1", "--pretty=%s"], { cwd: ctx.root });
  const node = await run("node", ["-v"], {});

  const report: Report = {
    product: "Mainspring",
    generatedAt: new Date().toISOString(),
    commit: commit.stdout.trim(),
    commitSubject: subject.stdout.trim(),
    environment: { node: node.stdout.trim(), platform: `${process.platform}-${process.arch}`, evalRoot: root },
    deployment: {
      chainId: ctx.deployment.chainId,
      rpc: ctx.deployment.rpc,
      registry: ctx.deployment.registry,
      apiBase: ctx.deployment.apiBase,
      site: ctx.deployment.site,
    },
    results: normalized,
    groups,
    overall,
    counts,
    runtimeMs: Date.now() - started,
  };

  writeReports(report, criteria.criteria, ctx, flow);
  console.log(
    JSON.stringify({
      overall: Number((overall.score * 100).toFixed(1)),
      auto: overall.autoScore === null ? null : Number((overall.autoScore * 100).toFixed(1)),
      counts,
      groups: groups.map((g) => ({ group: g.group, score: Number((g.score * 100).toFixed(1)) })),
      failed: normalized.filter((r) => r.verdict === "fail").map((r) => r.id),
      blocked: normalized.filter((r) => r.verdict === "blocked").map((r) => r.id),
      report: ctx.paths.reportMd,
    }),
  );
}

main()
  .then(() => {
    // The report is written synchronously before this resolves, so the artifacts are on disk. Exit
    // explicitly: a stray handle (a socket, a browser, a stream reader) otherwise keeps the process
    // alive long after the run is over and a finished run looks hung.
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
