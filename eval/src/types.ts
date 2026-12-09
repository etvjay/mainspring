export type Group = "protocol" | "security" | "experience" | "reproducibility";

/** A verdict is only ever one of these. `needs-human` is not a soft pass. */
export type Verdict = "pass" | "fail" | "blocked" | "needs-human";

export interface Criterion {
  id: string;
  group: Group;
  text: string;
  check: string;
  auto: boolean;
}

export interface CriterionResult {
  id: string;
  group: Group;
  text: string;
  check: string;
  auto: boolean;
  verdict: Verdict;
  /** Wall-clock milliseconds the check spent. 0 for needs-human. */
  durationMs: number;
  /** What was executed, verbatim, so a reader can rerun it. */
  command?: string;
  /** Output that decided the verdict. Real excerpts, never paraphrased. */
  evidence: string[];
  /** Why the criterion is not `pass`; required for fail and blocked. */
  reason?: string;
  /** Measured facts a human checklist can lean on (e.g. the runner observed this on chain). */
  observed?: string;
}

export interface GroupScore {
  group: Group;
  weight: number;
  criteria: number;
  pass: number;
  fail: number;
  blocked: number;
  needsHuman: number;
  /** passing weight inside the group, over the group's total weight */
  score: number;
  /** score counted over auto criteria only (needs-human excluded from the denominator) */
  autoScore: number | null;
  weighted: number;
}

export interface Report {
  product: string;
  generatedAt: string;
  commit: string;
  commitSubject: string;
  environment: Record<string, string>;
  deployment: { chainId: number; rpc: string; registry: string; apiBase: string; site: string };
  results: CriterionResult[];
  groups: GroupScore[];
  overall: {
    /** passing weight / all weight; needs-human counts as not passed (the gate number) */
    score: number;
    /** passing weight / weight of criteria that could be answered automatically */
    autoScore: number | null;
    weightedSum: number;
    arithmetic: string;
  };
  counts: Record<Verdict, number>;
  runtimeMs: number;
}
