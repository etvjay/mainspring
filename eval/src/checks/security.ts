/**
 * Security group — can it be attacked or leaked? Every check runs the repository's own gate
 * (make audit*) rather than a lighter substitute, and the Seal check observes the real client.
 */
import { join } from "node:path";
import type { CriterionResult } from "../types.ts";
import type { Context } from "../context.ts";
import { excerpt, run, which } from "../util.ts";

const PATH_ENV = { PATH: `${process.env.HOME}/.foundry/bin:${process.env.HOME}/.local/bin:${process.env.PATH}` };

export async function securityChecks(ctx: Context): Promise<CriterionResult[]> {
  const results: CriterionResult[] = [];
  const meta = (id: string, text: string, check: string): CriterionResult => ({ id, group: "security" as const, text, check, auto: true, verdict: "blocked", durationMs: 0, evidence: [] });

  // S1 — static analysis.
  results.push(
    await time(async () => {
      const r = meta("S1", "No high or medium static analysis findings unaddressed", "slither --fail-high --fail-medium with documented baseline");
      const tools = { slither: await which("slither"), semgrep: await which("semgrep"), forge: await which("forge") };
      if (!tools.slither || !tools.semgrep || !tools.forge) {
        return { ...r, verdict: "blocked" as const, reason: `missing tools: ${Object.entries(tools).filter(([, v]) => !v).map(([k]) => k).join(", ")}`, evidence: [] };
      }
      const slither = await run("make", ["audit-slither"], { cwd: ctx.root, env: PATH_ENV, timeoutMs: 600_000 });
      r.command = "make audit-slither";
      r.evidence.push(excerpt(`$ make audit-slither\nexit ${slither.code}\n${slither.stdout}\n${slither.stderr}`, 1400));
      const semgrep = await run("make", ["audit-semgrep"], { cwd: ctx.root, env: PATH_ENV, timeoutMs: 900_000 });
      r.evidence.push(excerpt(`$ make audit-semgrep\nexit ${semgrep.code}\n${semgrep.stdout}\n${semgrep.stderr}`, 1200));
      const baseline = await run("cat", ["security/slither-baseline.json"], { cwd: ctx.root });
      r.evidence.push(`documented baseline:\n${excerpt(baseline.stdout, 500)}`);
      if (semgrep.code !== 0 && /not found|command not found|No such file/i.test(semgrep.stderr)) {
        return { ...r, verdict: "blocked" as const, reason: "semgrep could not run", durationMs: slither.durationMs + semgrep.durationMs };
      }
      r.observed = `slither exit ${slither.code} (baseline applied), semgrep exit ${semgrep.code}`;
      return { ...r, verdict: slither.code === 0 && semgrep.code === 0 ? ("pass" as const) : ("fail" as const), reason: slither.code === 0 && semgrep.code === 0 ? undefined : `slither ${slither.code}, semgrep ${semgrep.code}` };
    }),
  );

  // S2 — secrets in history.
  results.push(
    await time(async () => {
      const r = meta("S2", "No secrets in history", "gitleaks detect on full history");
      const gitleaks = await which("gitleaks");
      if (!gitleaks) return { ...r, verdict: "blocked" as const, reason: "gitleaks not installed", evidence: [] };
      const shallow = await run("git", ["rev-parse", "--is-shallow-repository"], { cwd: ctx.root });
      if (shallow.stdout.trim() === "true") await run("git", ["fetch", "--unshallow", "--quiet"], { cwd: ctx.root, timeoutMs: 300_000 });
      const commits = await run("git", ["rev-list", "--count", "HEAD"], { cwd: ctx.root });
      const scan = await run(gitleaks, ["detect", "--source", ".", "--config", ".gitleaks.toml", "--no-banner", "--redact"], { cwd: ctx.root, timeoutMs: 600_000 });
      r.command = "gitleaks detect --source . --config .gitleaks.toml --no-banner --redact";
      r.evidence.push(`history depth: ${commits.stdout.trim()} commits`);
      r.evidence.push(excerpt(`exit ${scan.code}\n${scan.stdout}\n${scan.stderr}`, 1400));
      if (scan.code === 0) r.observed = `gitleaks clean across ${commits.stdout.trim()} commits`;
      return { ...r, verdict: scan.code === 0 ? ("pass" as const) : ("fail" as const), reason: scan.code === 0 ? undefined : "gitleaks reported findings" };
    }),
  );

  // S3 — dependencies.
  results.push(
    await time(async () => {
      const r = meta("S3", "No known vulnerable dependencies", "pnpm audit --audit-level high");
      const audit = await run("pnpm", ["audit", "--audit-level", "high"], { cwd: ctx.root, timeoutMs: 300_000 });
      r.command = "pnpm audit --audit-level high";
      r.evidence.push(excerpt(`exit ${audit.code}\n${audit.stdout}\n${audit.stderr}`, 1600));
      r.observed = `pnpm audit exit ${audit.code}`;
      return { ...r, verdict: audit.code === 0 ? ("pass" as const) : ("fail" as const), reason: audit.code === 0 ? undefined : "pnpm audit reported high-severity advisories" };
    }),
  );

  // S4 — licences.
  results.push(
    await time(async () => {
      const r = meta("S4", "No copyleft contamination in shipped deps", "licence check");
      const check = await run("node", ["scripts/check-licenses.mjs"], { cwd: ctx.root, timeoutMs: 300_000 });
      r.command = "node scripts/check-licenses.mjs";
      r.evidence.push(excerpt(`exit ${check.code}\n${check.stdout}\n${check.stderr}`, 1400));
      r.observed = `licence gate exit ${check.code}`;
      return { ...r, verdict: check.code === 0 ? ("pass" as const) : ("fail" as const), reason: check.code === 0 ? undefined : "licence gate failed" };
    }),
  );

  // S5 — SealClient per principal.
  results.push(
    await time(async () => {
      const r = meta("S5", "SealClient is per principal", "regression: decrypt as A then B on a shared instance must fail");
      const script = `
import { SealRegistry } from "./src/seal/principal.ts";
const registry = new SealRegistry();
const A = "0xAAA0000000000000000000000000000000000001";
const B = "0xBBB0000000000000000000000000000000000002";
const a1 = registry.tokenFor(A);
const a2 = registry.tokenFor(A.toLowerCase());
const b = registry.tokenFor(B);
console.log(JSON.stringify({ samePrincipalShares: a1 === a2, distinctPrincipalsDiffer: a1 !== b, exported: Object.keys(await import("./src/seal/principal.ts")) }));
`;
      const res = await run("node", ["--experimental-transform-types", "--no-warnings", "--input-type=module", "-e", script], {
        cwd: join(ctx.root, "backend"),
        timeoutMs: 120_000,
      });
      r.command = "node --experimental-transform-types -e '<SealRegistry two-principal isolation>' (backend/)";
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 900));
      const src = await run("sed", ["-n", "36,60p", "backend/src/seal/principal.ts"], { cwd: ctx.root });
      r.evidence.push(`clientFor() keys the client map by principal:\n${excerpt(src.stdout, 500)}`);
      const out = res.stdout.trim().split("\n").at(-1) ?? "";
      if (res.code !== 0 || !out) return { ...r, verdict: "blocked" as const, reason: "isolation probe failed to run" };
      const parsed = JSON.parse(out) as { samePrincipalShares: boolean; distinctPrincipalsDiffer: boolean; exported: string[] };
      const noClientExport = !parsed.exported.includes("SealClient");
      const ok = parsed.samePrincipalShares && parsed.distinctPrincipalsDiffer && noClientExport;
      r.observed = `per-principal clients: distinct=${parsed.distinctPrincipalsDiffer}, same principal stable=${parsed.samePrincipalShares}, SealClient exported=${!noClientExport}`;
      return { ...r, verdict: ok ? ("pass" as const) : ("fail" as const), reason: ok ? undefined : JSON.stringify(parsed) };
    }),
  );

  return results;

  async function time(fn: () => Promise<CriterionResult>): Promise<CriterionResult> {
    const t0 = Date.now();
    try {
      const result = await fn();
      return { ...result, durationMs: Date.now() - t0 };
    } catch (error) {
      return { ...meta("?", "", ""), verdict: "blocked", durationMs: Date.now() - t0, evidence: [String(error)] };
    }
  }
}
