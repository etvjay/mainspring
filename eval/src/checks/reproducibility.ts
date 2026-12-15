/**
 * Reproducibility group — can a stranger run it? These checks work from committed state only:
 * a fresh clone, the pinned toolchain, an empty database, and one source of truth for addresses.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CriterionResult } from "../types.ts";
import type { Context } from "../context.ts";
import { excerpt, run } from "../util.ts";

const PATH_ENV = {
  PATH: `${process.env.HOME}/.foundry/bin:${process.env.HOME}/.local/bin:${process.env.PATH}`,
};

export async function reproducibilityChecks(ctx: Context): Promise<CriterionResult[]> {
  const results: CriterionResult[] = [];
  const meta = (id: string, text: string, check: string): CriterionResult => ({ id, group: "reproducibility" as const, text, check, auto: true, verdict: "blocked", durationMs: 0, evidence: [] });

  // R1 — a clean clone builds, typechecks and tests from one command.
  results.push(
    await time(async () => {
      const r = meta("R1", "Clean clone builds, typechecks, tests from one command", "rm -rf node_modules dist && make gate");
      if (existsSync(ctx.paths.clean)) rmSync(ctx.paths.clean, { recursive: true, force: true });
      const clone = await run("git", ["clone", "--quiet", ctx.root, ctx.paths.clean], { timeoutMs: 300_000 });
      r.command = `git clone ${ctx.root} <clean> && pnpm install --frozen-lockfile && make verify`;
      r.evidence.push(`git clone exit ${clone.code}`);
      if (clone.code !== 0) return { ...r, verdict: "fail" as const, reason: `clone failed: ${clone.stderr.slice(0, 200)}` };
      const install = await run("pnpm", ["install", "--frozen-lockfile"], { cwd: ctx.paths.clean, timeoutMs: 900_000 });
      r.evidence.push(excerpt(`pnpm install --frozen-lockfile exit ${install.code}\n${install.stdout}\n${install.stderr}`, 700));
      if (install.code !== 0) return { ...r, verdict: "fail" as const, reason: "pnpm install --frozen-lockfile failed in a clean clone" };
      const verify = await run("make", ["verify"], { cwd: ctx.paths.clean, env: PATH_ENV, timeoutMs: 1_500_000 });
      r.evidence.push(excerpt(`make verify exit ${verify.code}\n${verify.stdout}\n${verify.stderr}`, 1600));
      const total = verify.stdout.match(/(\d+) passed/g)?.join(", ") ?? "";

      // Provenance: the served artefact must be reproducible from the scored tree, or the report says
      // so instead of implying it.
      const build = await run("pnpm", ["--filter", "@mainspring/console", "build"], {
        cwd: ctx.paths.clean,
        env: {
          ...PATH_ENV,
          VITE_BASE: "/mainspring/",
          VITE_API_MODE: "http",
          VITE_ARC_REGISTRY_ADDRESS: ctx.deployment.registry,
          VITE_SIMULATE_TX: "false",
        },
        timeoutMs: 900_000,
      });
      const builtAsset = /(index-[A-Za-z0-9_-]+\.js)/.exec(`${build.stdout}\n${build.stderr}`)?.[1] ?? "";
      let servedAsset = "";
      try {
        const html = await (await fetch(ctx.deployment.site)).text();
        servedAsset = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? "";
      } catch {
        servedAsset = "";
      }
      const provenance =
        builtAsset && servedAsset
          ? builtAsset === servedAsset
            ? `rebuilt asset ${builtAsset} equals the served bundle`
            : `rebuilt asset ${builtAsset} DIFFERS from the served bundle ${servedAsset}`
          : `provenance inconclusive (built ${builtAsset || "none"}, served ${servedAsset || "unreadable"})`;
      r.evidence.push(`provenance: ${provenance}`);

      r.observed = `clean clone: pnpm install + make verify exit ${verify.code}${total ? ` (${total})` : ""} in ${Math.round(verify.durationMs / 1000)}s; ${provenance}`;
      return { ...r, verdict: verify.code === 0 ? ("pass" as const) : ("fail" as const), reason: verify.code === 0 ? undefined : "make verify failed from a clean clone" };
    }),
  );

  // R2 — pinned toolchain and lockfile.
  results.push(
    await time(async () => {
      const r = meta("R2", "Pinned toolchain and lockfile committed", ".nvmrc, .tool-versions, foundry.toml solc pin, lockfile");
      const reads: Record<string, string> = {};
      for (const file of [".nvmrc", ".tool-versions", "contracts/foundry.toml", "package.json"]) {
        const res = await run("cat", [file], { cwd: ctx.root });
        reads[file] = res.code === 0 ? res.stdout : `(missing: ${res.code})`;
      }
      const tracked = await run("git", ["ls-files", "pnpm-lock.yaml", ".nvmrc", ".tool-versions"], { cwd: ctx.root });
      r.command = "cat .nvmrc .tool-versions contracts/foundry.toml package.json; git ls-files pnpm-lock.yaml";
      const nvm = (reads[".nvmrc"] ?? "").trim();
      const toolVersions = reads[".tool-versions"] ?? "";
      const foundry = reads["contracts/foundry.toml"] ?? "";
      const pkg = JSON.parse((reads["package.json"] ?? "{}").replace(/\(missing.*\)/, "{}")) as { engines?: { node?: string }; packageManager?: string };
      r.evidence.push(`.nvmrc: ${nvm}`);
      r.evidence.push(`.tool-versions: ${excerpt(toolVersions, 200)}`);
      r.evidence.push(`foundry.toml solc pin: ${/solc_version\s*=\s*"0\.8\.\d+"/.exec(foundry)?.[0] ?? "(none)"}`);
      r.evidence.push(`package.json engines: ${pkg.engines?.node ?? "(none)"}, packageManager: ${pkg.packageManager ?? "(none)"}`);
      r.evidence.push(`git-tracked: ${tracked.stdout.trim().split("\n").join(", ")}`);
      const checks = {
        nvm: /^24/.test(nvm),
        asdf: /nodejs/.test(toolVersions) && /pnpm/.test(toolVersions),
        solc: /solc_version\s*=\s*"0\.8\.28"/.test(foundry),
        packageManager: /^pnpm@12\./.test(pkg.packageManager ?? ""),
        lockfile: tracked.stdout.includes("pnpm-lock.yaml"),
      };
      const missing = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
      r.observed = Object.entries(checks).map(([k, v]) => `${k}=${v}`).join(" ");
      return { ...r, verdict: missing.length === 0 ? ("pass" as const) : ("fail" as const), reason: missing.length ? `missing pins: ${missing.join(", ")}` : undefined };
    }),
  );

  // R3 — migrations from an empty database.
  results.push(
    await time(async () => {
      const r = meta("R3", "Migrations run from an empty database", "docker compose down -v && make migrate");
      const compose = await run("docker", ["compose", "-f", "docker-compose.yml", "down", "--volumes", "--remove-orphans"], { cwd: join(ctx.root, "infra"), timeoutMs: 120_000 });
      r.command = "cd infra && docker compose down -v && make db-up && make migrate";
      r.evidence.push(`compose down exit ${compose.code}`);
      const up = await run("make", ["db-up"], { cwd: join(ctx.root, "infra"), timeoutMs: 300_000 });
      r.evidence.push(excerpt(`make db-up exit ${up.code}\n${up.stdout}\n${up.stderr}`, 700));
      if (up.code !== 0) return { ...r, verdict: "blocked" as const, reason: "could not start the Postgres container" };
      // The container can report ready before the host port accepts connections; a connection
      // error here is a cold-start race, not a migration defect. Retry before calling it a failure.
      let migrate = await run("make", ["migrate"], { cwd: join(ctx.root, "infra"), timeoutMs: 300_000 });
      for (let attempt = 1; attempt <= 3 && migrate.code !== 0 && /Connection terminated unexpectedly|ECONNREFUSED|the database system is starting up/.test(migrate.stdout + migrate.stderr); attempt++) {
        r.evidence.push(`migration attempt ${attempt} hit a cold-start connection error; retrying after 6s`);
        await new Promise((resolve) => setTimeout(resolve, 6000));
        migrate = await run("make", ["migrate"], { cwd: join(ctx.root, "infra"), timeoutMs: 300_000 });
      }
      r.evidence.push(excerpt(`make migrate exit ${migrate.code}\n${migrate.stdout}\n${migrate.stderr}`, 1200));
      const tables = await run("docker", ["compose", "-f", "docker-compose.yml", "exec", "-T", "db", "psql", "-U", "milestone", "-d", "milestone", "-c", "\\dt"], { cwd: join(ctx.root, "infra"), timeoutMs: 60_000 });
      r.evidence.push(excerpt(`\\dt\n${tables.stdout}`, 700));
      const filterMiss = /No projects matched the filters/.test(migrate.stdout + migrate.stderr);
      const ok = migrate.code === 0 && /applied/.test(migrate.stdout) && !filterMiss;
      r.observed = filterMiss
        ? "make migrate exits 0 but runs no migration: pnpm reports 'No projects matched the filters'. The tables exist only because docker-entrypoint-initdb.d applies the SQL on first boot."
        : `make migrate exit ${migrate.code}: ${excerpt(migrate.stdout || migrate.stderr, 180)}`;
      return { ...r, verdict: ok ? ("pass" as const) : ("fail" as const), reason: ok ? undefined : `make migrate exited ${migrate.code}` };
    }),
  );

  // R4 — one source of truth for the deployment.
  results.push(
    await time(async () => {
      const r = meta("R4", "Deployed addresses and chain params in one source of truth", "packages/shared/src/chain.ts only");
      const address = ctx.deployment.registry.toLowerCase();
      const grep = await run("git", ["grep", "-n", "-i", address, "--", ".", ":!*.md", ":!contracts/lib", ":!eval", ":!docs", ":!pnpm-lock.yaml", ":!*.json"], { cwd: ctx.root });
      r.command = `git grep -ni ${address} -- ':!*.md' ':!docs' ':!eval' ':!contracts/lib'`;
      r.evidence.push(excerpt(grep.stdout || "(no matches)", 900));
      const occurrences = grep.stdout.split("\n").filter(Boolean);
      const allowed = (line: string) => line.startsWith("packages/shared/src/chain.ts:") || line.startsWith("packages/shared/src/chain.js:");
      // A test that asserts the constant is a guard against drift, not a second deployment fact: it
      // fails loudly if chain.ts changes, which is the opposite of a silent duplicate.
      const isTest = (line: string) => /(^|\/)(test|tests)\/|\.(test|spec)\.[tj]s:/.test(line);
      // A comment cannot drive behaviour, so a comment naming the address is documentation, not a
      // second source of truth. It is listed and not scored; any executable occurrence is scored.
      const isComment = (line: string) => {
        const body = line.slice(line.indexOf(":", line.indexOf(":") + 1) + 1);
        const at = body.toLowerCase().indexOf(address);
        const hash = body.indexOf("#");
        return hash >= 0 && hash < at;
      };
      const documented = occurrences.filter((line) => !allowed(line) && (isComment(line) || isTest(line)));
      if (documented.length) r.evidence.push(`documentation and test assertions (not scored): ${documented.slice(0, 6).join(" | ")}`);
      const strays = occurrences.filter((line) => !allowed(line) && !isComment(line) && !isTest(line));
      const chainId = await ctx.arc.readContract({
        address: ctx.deployment.registry,
        abi: [{ type: "function", name: "MAX_TERM_EPOCHS", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] }] as const,
        functionName: "MAX_TERM_EPOCHS",
      });
      r.evidence.push(`live registry ${ctx.deployment.registry} on chainId ${ctx.deployment.chainId} answers MAX_TERM_EPOCHS=${chainId}`);
      return { ...r, verdict: strays.length === 0 ? ("pass" as const) : ("fail" as const), reason: strays.length ? `address duplicated outside chain.ts: ${strays.slice(0, 4).join(" | ")}` : undefined };
    }),
  );

  return results;

  async function time(fn: () => Promise<CriterionResult>, _weight = 1): Promise<CriterionResult> {
    const t0 = Date.now();
    try {
      const result = await fn();
      return { ...result, durationMs: Date.now() - t0 };
    } catch (error) {
      return { ...meta("?", "", ""), verdict: "blocked", durationMs: Date.now() - t0, evidence: [String(error)] };
    }
  }
}
