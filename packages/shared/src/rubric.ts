/**
 * Rendering a rubric for the people who sign it.
 *
 * A rubric is machine-checkable, but it is agreed by people. This module turns it into two
 * presentations of the same bytes:
 *
 *   - **markdown**: one section per clause, quoting the sentence it came from, what settles it, the
 *     threshold and the evidence required, under a header naming the agreement, the rubric hash, the
 *     compiler and the model;
 *   - **digest**: a plain-text, line-oriented form used as the signature preimage. It contains no
 *     markdown, no timestamps and no locale-dependent formatting, so the same rubric always produces
 *     the same bytes.
 *
 * Neither presentation is trusted to decide anything. The commitment is `rubricHash`; the digest is
 * for a human-readable signature, and `digestHash` is its keccak so a signer can bind both.
 */
import { keccak256, toBytes } from "viem";
import type { Predicate, Rubric, RubricClause } from "./policy.ts";
import { rubricHash } from "./policy.ts";
import type { Hex } from "./types.ts";

export const RUBRIC_DIGEST_DOMAIN = "ReactiveEventProtocol/rubric-digest/v1";

export interface RubricRenderContext {
  /** The agreement the rubric will settle. `0x` plus 64 hex characters. */
  agreementId: Hex;
  /** `PolicyCompiler.id`, e.g. `deterministic-stub/1`. */
  compiler: string;
  /** The model identifier, or `null` for the deterministic compiler. */
  model: string | null;
}

export interface RenderedRubric {
  markdown: string;
  /** Stable plain text, used directly as the signature preimage. */
  digest: string;
  /** keccak-256 of `digest`, so a signature over the text also binds its hash. */
  digestHash: Hex;
}

/** The number of obligations a clause's check enumerates, which its threshold may not exceed. */
function obligations(clause: RubricClause): number {
  switch (clause.kind) {
    case "judgement":
      return clause.check.risks.length;
    default:
      return 1;
  }
}

function showValue(predicate: Predicate): string {
  if (predicate.value === undefined) return `${predicate.path} ${predicate.op}`;
  return `${predicate.path} ${predicate.op} ${JSON.stringify(predicate.value)}`;
}

/** One sentence naming who or what settles the clause. Exported so the wording tests can read it. */
export function settlesBy(clause: RubricClause): string {
  switch (clause.kind) {
    case "mechanical":
      return `arithmetic on ${showValue(clause.check.predicate)}`;
    case "sourced": {
      const claims = clause.check.assert.map(showValue).join(", ");
      return `a verified ${clause.check.eventType} event from ${clause.check.sourceId} with claims ${claims}`;
    }
    case "judgement":
      return `one verbatim quote per risk for ${clause.check.risks.join(", ")}`;
    case "acceptance":
      return `acceptance by ${clause.check.by}`;
  }
}

function evidenceLine(clause: RubricClause): string {
  const parts: string[] = [];
  if (clause.evidence.fileTypes.length > 0) parts.push(`files ${clause.evidence.fileTypes.join(", ")}`);
  if (clause.evidence.eventTypes.length > 0) parts.push(`events ${clause.evidence.eventTypes.join(", ")}`);
  return parts.length > 0 ? parts.join("; ") : "none declared";
}

/** Extra prose a judgement clause needs a signer to read: the question and the bar. */
function judgementLines(clause: RubricClause): string[] {
  if (clause.kind !== "judgement") return [];
  return [`Question: ${clause.check.question}`, `Bar: ${clause.check.bar}`];
}

function markdownClause(clause: RubricClause): string {
  const source = clause.source.replace(/\s+/g, " ").trim();
  const lines = [
    `## ${clause.id}. ${clause.kind}`,
    "",
    `> ${source}`,
    "",
    `Settles by: ${settlesBy(clause)}`,
    ...judgementLines(clause),
    `Threshold: ${clause.threshold} of ${obligations(clause)}`,
    `Evidence required: ${evidenceLine(clause)}`,
    "",
  ];
  return lines.join("\n");
}

function digestClause(clause: RubricClause): string {
  const source = clause.source.replace(/\s+/g, " ").trim();
  return [
    `clause ${clause.id}`,
    `kind ${clause.kind}`,
    `source ${source}`,
    `settles ${settlesBy(clause)}`,
    `threshold ${clause.threshold} of ${obligations(clause)}`,
    `evidence ${evidenceLine(clause)}`,
  ].join("\n");
}

/**
 * Renders the rubric. Deterministic: the same rubric and context produce byte-identical markdown and
 * digest, with no clock, no locale and no map iteration order involved.
 */
export function renderRubric(rubric: Rubric, context: RubricRenderContext): RenderedRubric {
  const hash = rubricHash(rubric);
  const model = context.model ?? "none";
  const markdown = [
    "# Policy rubric",
    "",
    `Agreement: ${context.agreementId}`,
    `Rubric hash: ${hash}`,
    `Compiler: ${context.compiler}`,
    `Model: ${model}`,
    `Clauses: ${rubric.clauses.length}`,
    "",
    "Each clause quotes the sentence it came from. The rubric hash is the commitment the registry stores as policyHash.",
    "",
    ...rubric.clauses.map(markdownClause),
  ].join("\n");

  const digest = [
    RUBRIC_DIGEST_DOMAIN,
    `agreement ${context.agreementId}`,
    `rubric ${hash}`,
    `compiler ${context.compiler}`,
    `model ${model}`,
    ...rubric.clauses.map(digestClause),
    "",
  ].join("\n");

  return { markdown, digest, digestHash: keccak256(toBytes(digest)) };
}
