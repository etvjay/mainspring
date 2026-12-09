// Slither gate: fails on any High or Medium finding that is not in security/slither-baseline.json.
// Lows are reported and never block. Usage: node scripts/audit-slither.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const report = "/tmp/mainspring-slither.json";
const slither = [process.env.SLITHER, "slither", `${process.env.HOME}/.local/bin/slither`].find(
  (candidate) => candidate && existsSync(candidate),
);
if (!slither) throw new Error("slither not found: pipx install slither-analyzer, or set SLITHER");
// slither drives forge, so the child needs the foundry bin directory on PATH.
const PATH = [`${process.env.HOME}/.foundry/bin`, `${process.env.HOME}/.local/bin`, process.env.PATH].join(":");
try {
  execFileSync(slither, [".", "--json", report], { cwd: "contracts", stdio: "ignore", env: { ...process.env, PATH } });
} catch (error) {
  // slither exits non-zero when it reports findings; the JSON report is what the gate reads.
  if (!existsSync(report)) throw error;
}

const { results } = JSON.parse(readFileSync(report, "utf8"));
const baselinePath = fileURLToPath(new URL("../security/slither-baseline.json", import.meta.url));
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const accepted = new Set(baseline.accepted.map((entry) => `${entry.check}:${entry.impact}`));

const findings = (results.detectors ?? []).map((d) => ({
  check: d.check,
  impact: d.impact,
  confidence: d.confidence,
  description: d.description.split("\n")[0],
}));

const blocking = findings.filter(
  (f) => (f.impact === "High" || f.impact === "Medium") && !accepted.has(`${f.check}:${f.impact}`),
);

console.log(
  JSON.stringify(
    {
      totals: Object.entries(
        findings.reduce<Record<string, number>>((acc, f) => {
          acc[f.impact] = (acc[f.impact] ?? 0) + 1;
          return acc;
        }, {}),
      )
        .sort()
        .reduce<Record<string, number>>((acc, [impact, count]) => {
          acc[impact] = count;
          return acc;
        }, {}),
      blocking,
      accepted: baseline.accepted.map((entry) => `${entry.check} (${entry.impact}) — ${entry.reason}`),
      reported: findings.filter((f) => f.impact !== "High" && f.impact !== "Medium"),
    },
    null,
    2,
  ),
);

if (blocking.length > 0) {
  console.error(`slither: ${blocking.length} blocking finding(s)`);
  process.exit(1);
}
