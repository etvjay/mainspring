/**
 * Data-driven milestone rules. The condition comes from the agreement record, never from code,
 * so a new agreement condition is data rather than a deploy.
 */
import type { Condition, EvidenceManifest, Rule, RuleEvaluation } from "@mainspring/shared";

const OPS: Record<string, (actual: unknown, expected?: unknown) => boolean> = {
  ">=": (a, b) => Number(a) >= Number(b),
  ">": (a, b) => Number(a) > Number(b),
  "<=": (a, b) => Number(a) <= Number(b),
  "<": (a, b) => Number(a) < Number(b),
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  includes: (a, b) => (Array.isArray(a) ? a.includes(b) : String(a ?? "").includes(String(b))),
  exists: (a) => a !== undefined && a !== null && a !== "",
  "not-empty": (a) => (Array.isArray(a) ? a.length > 0 : Boolean(a)),
};

export function readPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined || typeof acc !== "object") return undefined;
    return (acc as Record<string, unknown>)[key];
  }, source);
}

function check(manifest: EvidenceManifest, condition: Condition) {
  const actual = readPath(manifest, condition.field);
  const op = OPS[condition.op];
  if (!op) {
    return { field: condition.field, op: condition.op, actual, ok: false };
  }
  const ok = condition.op === "exists" || condition.op === "not-empty" ? op(actual) : op(actual, condition.value);
  return { field: condition.field, op: condition.op, expected: condition.value, actual, ok };
}

/** Every `all` condition must hold; `any` needs one. Nested groups are supported. */
export function evaluateRule(rule: Rule, manifest: EvidenceManifest): RuleEvaluation {
  const walk = (node: Rule): Array<{ ok: boolean }> => {
    const collect = (entries: Array<Condition | Rule>): Array<{ ok: boolean }> =>
      entries.flatMap((entry) =>
        "all" in entry || "any" in entry ? walk(entry as Rule) : [check(manifest, entry as Condition)],
      );
    if (node.any) {
      const results = collect(node.any);
      return [{ ok: results.some((r) => r.ok) }];
    }
    return collect(node.all ?? []);
  };

  const results = walk(rule);
  const conditions = (rule.all ?? []).flatMap((entry) =>
    "all" in entry || "any" in entry ? [] : [check(manifest, entry as Condition)],
  );
  return { approved: results.every((r) => r.ok), conditions, evaluatedAt: new Date().toISOString() };
}
