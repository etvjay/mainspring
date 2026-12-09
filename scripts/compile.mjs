import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import solc from "solc";

const source = readFileSync("contracts/MilestoneRegistry.sol", "utf8");
const input = {
  language: "Solidity",
  sources: { "MilestoneRegistry.sol": { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errs = (out.errors ?? []).filter((e) => e.severity === "error");
if (errs.length) { console.error(errs.map((e) => e.formattedMessage).join("")); process.exit(1); }
const c = out.contracts["MilestoneRegistry.sol"].MilestoneRegistry;
mkdirSync("build", { recursive: true });
writeFileSync("build/MilestoneRegistry.json", JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2));
console.log(JSON.stringify({ ok: true, bytecodeBytes: c.evm.bytecode.object.length / 2, solc: solc.version() }));
