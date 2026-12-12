/**
 * The juror: an LLM adjudicator for clauses whose meaning is natural language.
 *
 *   adjudicate(input)  clause + evidence → graded, cited verdict + committed content bytes
 *   gradedAttestation  verdict → the payload the verifier's own key signs
 *   requireJuror       the configured model, or a refusal naming what is missing
 *
 * Nothing here signs, writes to a chain, or moves money.
 */
export { adjudicate, VERDICT_CONTENT_DOMAIN, type AdjudicateDeps } from "./adjudicate.ts";
export {
  GRADED_ATTESTATION_TYPEHASH,
  GRADED_ATTESTATION_TYPES,
  GRADED_ATTESTATION_TYPE_STRING,
  actionFor,
  baseAttestation,
  baseTypedData,
  gradedAttestation,
  gradedTypedData,
  type GradedAttestationInput,
  type GradedAttestationPayload,
  type TypedData,
} from "./attest.ts";
export { PROMPT_VERSION, VERDICT_JSON_SHAPE, buildMessages, repairPrompt, userPrompt } from "./prompt.ts";
export {
  OpenAiCompatibleJuror,
  appealModel,
  describeJuror,
  jurorSettings,
  requireJuror,
  type JurorModelOptions,
  type JurorSettings,
} from "./model.ts";
export type {
  AdjudicateInput,
  Adjudication,
  GroundingReport,
  GroundingStatus,
  JurorCitation,
  JurorDecision,
  JurorEvidence,
  JurorMessage,
  JurorModel,
  JurorReply,
  JurorStatus,
  JurorVerdict,
} from "./types.ts";
export { JUROR_DECISIONS, jurorError } from "./types.ts";
export { groundVerdict, parseDraft, refusedVerdict } from "./verdict.ts";
