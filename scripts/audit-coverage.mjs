// Forge coverage gate. Floors are the measured values, not aspirations: they exist so a change
// that removes coverage fails here instead of being noticed in review.
import { execSync } from "node:child_process";

const FLOORS = { lines: 95, statements: 85, functions: 100, branches: 50 };

const output = execSync("forge coverage --report summary", { cwd: "contracts", encoding: "utf8" });
const row = output.split("\n").find((line) => line.includes("src/ReactiveEventRegistry.sol"));
if (!row) throw new Error("coverage summary did not include ReactiveEventRegistry.sol");

const pct = (cell) => Number((cell.match(/([\d.]+)%/) ?? [])[1] ?? Number.NaN);
const cells = row.split("|").map((c) => c.trim());
const measured = {
  lines: pct(cells[2] ?? ""),
  statements: pct(cells[3] ?? ""),
  branches: pct(cells[4] ?? ""),
  functions: pct(cells[5] ?? ""),
};

const failures = Object.entries(FLOORS).filter(([metric, floor]) => !(measured[metric] >= floor));

console.log(
  JSON.stringify(
    { measured, floors: FLOORS, failures: failures.map(([m, f]) => ({ metric: m, floor: f, measured: measured[m] })) },
    null,
    2,
  ),
);
if (failures.length > 0) process.exit(1);
