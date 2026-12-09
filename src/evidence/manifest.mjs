// Evidence manifest + a small data-driven rule language. The rule comes from the agreement,
// never from code paths, so a new agreement condition is data, not a deploy.
import { keccak256, toHex } from "viem";

export const MANIFEST_VERSION = 1;

export function buildManifest({ agreementId, milestoneId, submittedBy, deliverables, metrics = {}, attachments = [] }) {
  return {
    version: MANIFEST_VERSION,
    agreementId,
    milestoneId,
    submittedBy,
    submittedAt: new Date().toISOString(),
    deliverables,
    metrics,
    attachments,
  };
}

/** Canonical bytes of the manifest: the evidence hash is keccak256 over these bytes. */
export function manifestBytes(manifest) {
  return new TextEncoder().encode(JSON.stringify(manifest));
}

export function evidenceHashOf(manifest) {
  return keccak256(toHex(JSON.stringify(manifest)));
}

const OPS = {
  ">=": (a, b) => Number(a) >= Number(b),
  ">": (a, b) => Number(a) > Number(b),
  "<=": (a, b) => Number(a) <= Number(b),
  "<": (a, b) => Number(a) < Number(b),
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  includes: (a, b) => Array.isArray(a) ? a.includes(b) : String(a ?? "").includes(String(b)),
  exists: (a) => a !== undefined && a !== null && a !== "",
  "not-empty": (a) => Array.isArray(a) ? a.length > 0 : Boolean(a),
};

function readPath(obj, path) {
  return path.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

/**
 * Rule shape:
 *   { all: [ Condition | {any: [Condition]} ] }
 *   Condition: { field, op, value? }
 *   Condition may also be { field, op: "sha256-matches", value } for attachment digests.
 */
export function evaluateRule(rule, manifest) {
  const results = [];
  const check = (cond) => {
    const actual = readPath(manifest, cond.field);
    const fn = OPS[cond.op];
    if (!fn) return { field: cond.field, op: cond.op, ok: false, reason: `unknown op ${cond.op}`, actual };
    const ok = cond.op === "exists" || cond.op === "not-empty" ? fn(actual) : fn(actual, cond.value);
    return { field: cond.field, op: cond.op, expected: cond.value, actual, ok };
  };
  const walk = (node) => {
    if (node.any) {
      const sub = node.any.map((c) => (c.all || c.any ? walk(c) : check(c)));
      const flat = sub.flat();
      results.push({ any: flat });
      return flat;
    }
    if (node.all) {
      const flat = node.all.map((c) => (c.all || c.any ? walk(c) : check(c))).flat();
      return flat;
    }
    return [check(node)];
  };
  const flat = walk(rule);
  const conditions = flat.filter((r) => !r.any);
  const approved = conditions.every((r) => r.ok);
  return { approved, conditions, evaluatedAt: new Date().toISOString() };
}
