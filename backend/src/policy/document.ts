import type { Rule } from "@mainspring/shared";
import { keccak256, toHex } from "viem";

/**
 * The policy document is the rule the verifier applies, committed by hash. The registry stores only
 * `policyHash`/`policyVersion`, so the document is what makes those two words mean something: an
 * automated verifier re-hashes the document it was configured with and refuses to attest unless the
 * chain carries the same hash. Change the rule and the hash changes.
 */
export interface PolicyDocument {
  version: number;
  /** The registry the document applies to; the same rule on another deployment is another policy. */
  registry: `0x${string}`;
  rule: Rule;
}

/** Deterministic JSON: object keys sorted at every depth, no whitespace. Arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

export function policyDocumentHash(document: PolicyDocument): `0x${string}` {
  return keccak256(toHex(canonicalJson(document)));
}
