#!/usr/bin/env node
/**
 * Swaps the provisional registry ABI for the one forge emits.
 *
 *   pnpm --filter @reactive/shared import-abi [path-to-abi.json]
 *
 * Default source: ~/.capy/drive/captain-captain/handoffs/registry-abi.json
 * Accepts either a bare array or { "abi": [...] }. Refuses an ABI missing a
 * function the console calls, so a rename cannot land silently.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED = [
  "signAgreement",
  "fundAgreement",
  "submitMilestone",
  "verifyMilestone",
  "rejectMilestone",
  "agreementState",
  "milestoneState",
];

const source =
  process.argv[2] ?? join(homedir(), ".capy/drive/captain-captain/handoffs/registry-abi.json");
const raw = JSON.parse(readFileSync(source, "utf8"));
const abi = Array.isArray(raw) ? raw : raw.abi;
if (!Array.isArray(abi)) {
  console.error(`No ABI array in ${source}`);
  process.exit(1);
}

const functions = new Set(abi.filter((item) => item.type === "function").map((item) => item.name));
const missing = REQUIRED.filter((name) => !functions.has(name));
if (missing.length) {
  console.error(`ABI is missing functions the console calls: ${missing.join(", ")}`);
  console.error(`Found: ${[...functions].join(", ")}`);
  process.exit(1);
}

const target = join(dirname(fileURLToPath(import.meta.url)), "../src/abis/registry.ts");
const body = `/**
 * ReactiveEventRegistry surface, generated from forge output.
 * EIP-712 domain: { name: "ReactiveEventProtocol", version: "1", chainId: 5042002 }.
 * The schema field is \`milestoneId\`; the console calls it a stage.
 */
export const reactiveEventRegistryAbi = ${JSON.stringify(abi, null, 2)} as const;
`;
writeFileSync(target, body);
console.log(`Wrote ${abi.length} ABI entries from ${source} to ${target}`);
console.log(`Functions: ${[...functions].join(", ")}`);
