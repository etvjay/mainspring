/**
 * Compile the golden fixture through whichever compiler is configured and print the result.
 *
 *   POLICY_COMPILER_API_KEY=… POLICY_COMPILER_MODEL=zai-org/GLM-5.3-Flash \
 *   POLICY_COMPILER_BASE_URL=https://api.tokenfactory.us-north1.nebius.com/v1/ \
 *   node --experimental-transform-types backend/scripts/prove-compiler.ts
 *
 * With no key it runs the deterministic compiler, so this doubles as the offline baseline. It prints
 * the compiler identity, every clause with its id and kind, every clarification, every refusal, and
 * the rendered digest hash. It never prints the key or the base URL.
 */
import { readFileSync } from "node:fs";
import { renderRubric } from "@mainspring/shared";
import { compileAgreement } from "../src/policy/compile.ts";
import { describeCompiler, selectCompiler } from "../src/policy/compilers.ts";

const agreement = readFileSync(new URL("../test/fixtures/freelance-agreement.txt", import.meta.url), "utf8").trim();
const status = describeCompiler();
const result = await compileAgreement({ agreement }, selectCompiler());

const rendered =
  result.rubric && status.kind === "model"
    ? renderRubric(result.rubric, {
        agreementId: "0x6c1d0c3a8fd4c1f0c0a4b0e0d0a0c0b0a0908070605040302010f0e0d0c0b0a",
        compiler: result.compiler,
        model: status.model,
      })
    : null;

console.log(
  JSON.stringify(
    {
      compiler: status,
      status: result.status,
      policyHash: result.policyHash,
      clauses: result.clauses.map((clause) => ({ id: clause.id, kind: clause.kind, source: clause.source })),
      clarify: result.clarify,
      refused: result.refused,
      uncovered: result.uncovered,
      ...(rendered ? { digestHash: rendered.digestHash } : {}),
    },
    null,
    2,
  ),
);
if (result.status !== "compiled") process.exitCode = 1;
