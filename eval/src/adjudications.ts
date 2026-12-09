/**
 * Verdicts a runner cannot produce alone but a person (or a second, independent reader) can settle
 * from evidence that is checkable after the fact: a transaction hash, a state read, a byte count.
 *
 * The rules are deliberately strict. An entry only ever moves a criterion off `needs-human` when it
 * carries the evidence that settled it, and the evidence is replayed into the report verbatim so a
 * reader can re-run the same reads. An entry cannot turn a `fail` into a `pass`: if the check ran and
 * said no, a file on disk does not get to overrule it.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CriterionResult, Verdict } from "./types.ts";

export interface Adjudication {
  verdict: Verdict;
  /** ISO instant the evidence was read. */
  verifiedAt: string;
  /** Who or what read it, so the claim has a responsible party. */
  by: string;
  /** The reads that settled it: hashes, balances, byte counts. Never prose alone. */
  evidence: string[];
  reason?: string;
}

interface AdjudicationFile {
  entries: Record<string, Adjudication>;
}

const MOVABLE: Verdict[] = ["needs-human", "blocked"];

export function loadAdjudications(dir: string): Record<string, Adjudication> {
  const path = process.env.EVAL_ADJUDICATIONS ?? join(dir, "adjudications.json");
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, "utf8")) as AdjudicationFile;
  return parsed.entries ?? {};
}

export function applyAdjudications(
  results: CriterionResult[],
  entries: Record<string, Adjudication>,
): { results: CriterionResult[]; applied: string[]; refused: string[] } {
  const applied: string[] = [];
  const refused: string[] = [];
  const out = results.map((result) => {
    const entry = entries[result.id];
    if (!entry) return result;
    if (!MOVABLE.includes(result.verdict) || !entry.evidence.length) {
      refused.push(result.id);
      return result;
    }
    applied.push(result.id);
    return {
      ...result,
      verdict: entry.verdict,
      reason: entry.reason,
      observed: [result.observed, `adjudicated ${entry.verifiedAt} by ${entry.by}`].filter(Boolean).join("; "),
      evidence: [
        ...result.evidence,
        `adjudication (${entry.by}, ${entry.verifiedAt}): ${entry.verdict}`,
        ...entry.evidence.map((line) => `adjudicated evidence: ${line}`),
      ],
    };
  });
  return { results: out, applied, refused };
}
