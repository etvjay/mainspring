/**
 * Score arithmetic and the two artefacts. The markdown repeats the JSON's evidence verbatim so a
 * reader who only opens report.md can still see what decided every verdict.
 */
import { writeFileSync } from "node:fs";
import type { Criterion, CriterionResult, Group, GroupScore, Report, Verdict } from "./types.ts";
import { checklistMarkdown } from "./human.ts";
import type { Flow } from "./e2e.ts";
import type { Context } from "./context.ts";

const GROUPS: Array<{ group: Group; weight: number; title: string }> = [
  { group: "protocol", weight: 40, title: "Protocol — does it do what the spec says, provably?" },
  { group: "security", weight: 25, title: "Security — can it be attacked or leaked?" },
  { group: "experience", weight: 20, title: "Experience — can a judge understand it in 90 seconds?" },
  { group: "reproducibility", weight: 15, title: "Reproducibility — can a stranger run it?" },
];

export function score(criteria: Criterion[], results: CriterionResult[]): { groups: GroupScore[]; overall: Report["overall"]; counts: Record<Verdict, number> } {
  const groups: GroupScore[] = GROUPS.map(({ group, weight }) => {
    const inGroup = criteria.filter((c) => c.group === group);
    const rows = results.filter((r) => r.group === group);
    const unit = weight / inGroup.length;
    const pass = rows.filter((r) => r.verdict === "pass").length;
    const fail = rows.filter((r) => r.verdict === "fail").length;
    const blocked = rows.filter((r) => r.verdict === "blocked").length;
    const needsHuman = rows.filter((r) => r.verdict === "needs-human").length;
    const autoRows = rows.filter((r) => r.auto);
    const autoPass = autoRows.filter((r) => r.verdict === "pass").length;
    return {
      group,
      weight,
      criteria: inGroup.length,
      pass,
      fail,
      blocked,
      needsHuman,
      score: (pass * unit) / weight,
      autoScore: autoRows.length ? autoPass / autoRows.length : null,
      weighted: pass * unit,
    };
  });

  const weightedSum = groups.reduce((sum, g) => sum + g.score * g.weight, 0);
  const allWeight = GROUPS.reduce((sum, g) => sum + g.weight, 0);
  const autoGroups = groups.filter((g) => g.autoScore !== null);
  const autoWeight = autoGroups.reduce((sum, g) => sum + g.weight, 0);
  const autoScore = autoWeight ? autoGroups.reduce((sum, g) => sum + (g.autoScore ?? 0) * g.weight, 0) / autoWeight : null;

  const counts: Record<Verdict, number> = {
    pass: results.filter((r) => r.verdict === "pass").length,
    fail: results.filter((r) => r.verdict === "fail").length,
    blocked: results.filter((r) => r.verdict === "blocked").length,
    "needs-human": results.filter((r) => r.verdict === "needs-human").length,
  };

  const arithmetic =
    groups.map((g) => `${g.group} ${(g.score * 100).toFixed(1)}% x ${g.weight} = ${(g.score * g.weight).toFixed(2)}`).join(" + ") +
    ` = ${weightedSum.toFixed(2)} / ${allWeight} = ${(weightedSum / allWeight).toFixed(4)}`;

  return {
    groups,
    counts,
    overall: {
      score: weightedSum / allWeight,
      autoScore,
      weightedSum,
      arithmetic,
    },
  };
}

export function writeReports(report: Report, criteria: Criterion[], ctx: Context, flow: Flow): void {
  writeFileSync(ctx.paths.reportJson, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(ctx.paths.reportMd, renderMarkdown(report, criteria, ctx, flow));
}

function icon(verdict: Verdict): string {
  return verdict === "pass" ? "PASS" : verdict === "fail" ? "FAIL" : verdict === "blocked" ? "BLOCKED" : "NEEDS-HUMAN";
}

function renderMarkdown(report: Report, criteria: Criterion[], ctx: Context, flow: Flow): string {
  const lines: string[] = [];
  lines.push(`# ${report.product} — evaluation report`);
  lines.push("");
  lines.push(`Generated ${report.generatedAt} from a fresh clone of \`${report.commit.slice(0, 12)}\` (${report.commitSubject}).`);
  lines.push("");
  lines.push(`**Overall: ${(report.overall.score * 100).toFixed(1)}%** — passing ${report.counts.pass} of ${criteria.length} criteria.`);
  lines.push("");
  lines.push(
    `${report.counts.pass} pass · ${report.counts.fail} fail · ${report.counts.blocked} blocked · ${report.counts["needs-human"]} need a human. ` +
      (report.overall.autoScore === null ? "" : `Scored over automatically-decidable criteria only: ${(report.overall.autoScore * 100).toFixed(1)}%.`) +
      " A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.",
  );
  lines.push("");
  lines.push("## Method notes");
  lines.push("");
  lines.push("Rubric v2026-12-13. Changes from the 2026-12-09 rubric, all made before this run was taken:");
  lines.push("");
  lines.push("- Seven criteria added: **P19** payee countersignature enforced by contract, **P20** a clause is the policy commitment, **P21** document pack pinned with a pack hash on Arc, **P22** rubrics durable across a restart, **P23** Walrus mainnet storage with Seal on testnet, **S7** evidence sealed before public storage, **E6** the clause-first wizard.");
  lines.push("- **P1, P5, P6, P8 and P11** are now machine-read from a live create-and-settle run instead of being a human checklist item.");
  lines.push("- **E5** was rewritten: the stage-page/blobId/expiry screen it described no longer exists, so it now checks the recorded settlement's provenance against the chain.");
  lines.push("- **E2, E3, E4 and E6** walk the current information architecture (`/app/…`); the retired `/agreements/…` console is no longer scored.");
  lines.push("- Every adjudication measured against the retired registry `0xe061688…` was moved to `adjudications.json#retired` and is not applied. No criterion in this report passes on a previous run.");
  lines.push("- The live demo settlement that P1/P5/P6/P8/P11/P19/P21/S7 read is rate-limited by the service to four runs an hour; when the limit is hit the harness reuses the run it recorded in this session and says so in the evidence. Every chain read and artifact fetch is made fresh.");
  lines.push("");
  lines.push("## Deployment under test");
  lines.push("");
  lines.push("| | |");
  lines.push("| --- | --- |");
  lines.push(`| Chain | ${report.deployment.chainId} (${report.deployment.rpc}) |`);
  lines.push(`| Registry | ${report.deployment.registry} |`);
  lines.push(`| API | ${report.deployment.apiBase} |`);
  lines.push(`| Site | ${report.deployment.site} |`);
  lines.push(`| Runtime | ${Math.round(report.runtimeMs / 1000)}s |`);
  lines.push("");
  lines.push("## Score");
  lines.push("");
  lines.push("| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const g of report.groups) {
    lines.push(`| ${g.group} | ${g.weight} | ${g.pass} | ${g.fail} | ${g.blocked} | ${g.needsHuman} | ${(g.score * 100).toFixed(1)}% | ${g.weighted.toFixed(2)} |`);
  }
  lines.push(`| **Overall** | 100 | ${report.counts.pass} | ${report.counts.fail} | ${report.counts.blocked} | ${report.counts["needs-human"]} | **${(report.overall.score * 100).toFixed(1)}%** | ${report.overall.weightedSum.toFixed(2)} |`);
  lines.push("");
  lines.push("Arithmetic:");
  lines.push("");
  lines.push("```");
  lines.push(report.overall.arithmetic);
  lines.push("```");
  lines.push("");
  if (flow.ran) {
    lines.push("## Live run");
    lines.push("");
    lines.push(
      `Agreement \`${flow.agreementId}\` registered in tx \`${flow.registerTx}\`: stage 0 approved and withdrawn, stage 1 rejected, ` +
        `escrow delta ${flow.escrowBalanceDelta} (6dp USDC). Schema: ${flow.policy ? `${flow.policy.stageCount} stages, ${flow.policy.termEpochs} epochs, flags ${flow.policy.flags}` : "n/a"}.`,
    );
    lines.push("");
  } else {
    lines.push("## Live run");
    lines.push("");
    lines.push(`The live end-to-end run did not complete: ${flow.error ?? "skipped"}. Every criterion that depends on it is blocked, not passed.`);
    lines.push("");
  }

  for (const { group, title } of GROUPS) {
    lines.push(`## ${title}`);
    lines.push("");
    for (const result of report.results.filter((r) => r.group === group)) {
      lines.push(`### ${result.id} — ${icon(result.verdict)} · ${result.text || "(unknown)"}`);
      lines.push("");
      lines.push(`*Check:* ${result.check}`);
      if (result.command) lines.push(`*Ran:* \`${result.command}\``);
      if (result.verdict !== "needs-human") lines.push(`*Duration:* ${(result.durationMs / 1000).toFixed(1)}s`);
      if (result.reason) lines.push(`*Why ${result.verdict}:* ${result.reason}`);
      if (result.observed) lines.push(`*Observed:* ${result.observed}`);
      lines.push("");
      if (result.evidence.length) {
        lines.push("```");
        for (const block of result.evidence) lines.push(block.trim(), "");
        lines.push("```");
        lines.push("");
      }
    }
  }

  lines.push("## Human checklist — answer in two minutes");
  lines.push("");
  lines.push("These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.");
  lines.push("");
  lines.push(checklistMarkdown(criteria, ctx, flow));
  lines.push("");
  lines.push("## How to rerun");
  lines.push("");
  lines.push("```bash");
  lines.push("cd eval && pnpm install && pnpm eval                 # full run (live chain, API, site, browser)");
  lines.push("pnpm eval --skip-e2e --skip-browser                   # static gates only");
  lines.push("```");
  lines.push("");
  lines.push("Point it at another deployment with `EVAL_HANDOFF=/path/to/chain.json` and `EVAL_KEYS=/path/to/demo-keys.json`.");
  lines.push("");
  return lines.join("\n");
}
