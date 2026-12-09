// Lists the branches forge coverage did not take, so the uncovered set is explicit rather than a
// percentage. Run from the repo root after `forge coverage --report lcov`.
import { readFileSync } from "node:fs";

const lcov = readFileSync("contracts/lcov.info", "utf8");
const records = lcov.split("end_of_record");
const file = process.env.COVERAGE_FILE ?? "src/ReactiveEventRegistry.sol";
const record = records.find((r) => r.includes(file));
if (!record) throw new Error(`no coverage record for ${file}`);

const byLine = new Map();
for (const line of record.split("\n")) {
  if (!line.startsWith("BRDA:")) continue;
  const [, lineNo, blockId, branchId, taken] = line.slice(5).split(",");
  const key = Number(lineNo);
  const entry = byLine.get(key) ?? { blocks: new Map(), untaken: [] };
  entry.blocks.set(blockId, (entry.blocks.get(blockId) ?? 0) + 1);
  if (taken === "0" || taken === "-") entry.untaken.push(branchId);
  byLine.set(key, entry);
}

const uncovered = [...byLine.entries()]
  .filter(([, entry]) => entry.untaken.length > 0)
  .map(([line, entry]) => ({ line, untakenBranches: entry.untaken.length, branchesOnLine: entry.blocks.size }));
console.log(JSON.stringify({ file, uncovered }, null, 2));
