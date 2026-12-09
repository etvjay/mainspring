// Forge coverage gate. Floors are the measured values, not aspirations: they exist so a change
// that removes coverage fails here instead of being noticed in review.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

// Measured 2026-12-09: lines 100, statements 99.24, functions 100, branches 96.43.
// One branch is deliberately unreachable: attest()'s `if (!a.active)` — nothing in v1 deactivates
// an agreement, so there is no transaction that can take it. It stays as a defensive check.
const FLOORS = { lines: 95, statements: 95, functions: 100, branches: 90 };

// Resolve forge explicitly: the foundry bin directory is not always on PATH in CI shells.
const forge = [process.env.FORGE, `${process.env.HOME}/.foundry/bin/forge`, "forge"].find(
  (candidate) => candidate && existsSync(candidate),
);
if (!forge) throw new Error("forge not found: install foundry or set FORGE");
const output = execSync(`${forge} coverage --report summary`, { cwd: "contracts", encoding: "utf8" });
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
