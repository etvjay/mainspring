import { ACTION, type ClauseVerdict, type Rubric, type VerdictDocument, verdictDocumentHash } from "@mainspring/shared";
import type { AgreementRecord, EvidenceManifest, RuleEvaluation } from "@mainspring/shared";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
/** Verification engine: fetch → decrypt (per-principal) → evaluate → hand back a signable payload. */
import { keccak256, toHex } from "viem";
import type { ArcClient } from "../chain/arc.ts";
import { deriveAttestationEventId, deriveHistory, headOf } from "../events/envelope-history.ts";
import { type ProducerSecrets, evaluateRubric } from "../policy/evaluate.ts";
import type { SealRegistry } from "../seal/principal.ts";
import type { WalrusStore } from "../walrus/uploader.ts";
import { evaluateRule } from "./rules.ts";

export interface EvaluateInput {
  agreement: AgreementRecord;
  milestoneId: number;
  arc: ArcClient;
  seal: SealRegistry;
  walrus: WalrusStore;
  suiAddress: string;
  suiKeypair: Ed25519Keypair;
  /** Evidence commitment as the chain holds it; the index copy can lag a poll behind. */
  onChainEvidenceHash?: `0x${string}`;
  deadlineSeconds?: number;
  /** The rubric compiled from prose, when the agreement has one. It replaces the legacy rule. */
  rubric?: Rubric | null;
  /** Producer id → HMAC secret, used to authenticate sourced events. */
  producerSecrets?: ProducerSecrets;
  /** Identifier of the compiler/model whose output shaped any judgement citation. */
  model?: string;
}

/** Exactly the `EventAttestation` struct the registry hashes; the verifier signs this as-is. */
export interface AttestationPayload {
  eventId: `0x${string}`;
  agreementId: `0x${string}`;
  milestoneId: number;
  action: number;
  evidenceHash: `0x${string}`;
  policyHash: `0x${string}`;
  policyVersion: number;
  actionSequence: bigint;
  deadline: bigint;
}

export interface EvaluateResult {
  milestoneId: number;
  approved: boolean;
  action: number;
  rule: RuleEvaluation;
  manifest: EvidenceManifest;
  /** Per-clause detail. Empty for a legacy single-rule agreement. */
  clauses: ClauseVerdict[];
  /**
   * The sealed verdict document and its hash, present only for a rubric agreement. The chain record
   * is still one attestation signature; this document is what that signature's evidence hash binds.
   */
  verdict?: { document: VerdictDocument; hash: `0x${string}`; model: string };
  /**
   * The head of the chain-derived history at evaluation time. The attestation id commits to it,
   * so a signer that cannot read Arc (the console) must sign against this value rather than
   * derive one from local state.
   */
  previousEventId: `0x${string}` | null;
  /** Preimage for the verifier to sign with its own key. This service never signs it. */
  attestation: AttestationPayload;
  timings: { decryptAndEvaluateMs: number };
}

export function evidenceHashOf(manifest: EvidenceManifest): `0x${string}` {
  return keccak256(toHex(JSON.stringify(manifest)));
}

export async function evaluateEvidence(input: EvaluateInput): Promise<EvaluateResult> {
  const { agreement, milestoneId, arc, seal, walrus } = input;
  const milestone = agreement.milestones.find((m) => m.id === milestoneId);
  if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
  if (!milestone.blobId) throw Object.assign(new Error("milestone has no evidence blob"), { status: 409 });
  const committed = (input.onChainEvidenceHash ?? milestone.evidenceHash) as `0x${string}` | null;

  const started = Date.now();
  const ciphertext = await walrus.readHttp(milestone.blobId);
  const plain = await seal.decrypt({
    principalAddress: input.suiAddress,
    encryptedObject: ciphertext,
    packageId: agreement.seal.packageId,
    commitment: Buffer.from(agreement.seal.commitment.replace(/^0x/, ""), "hex"),
    policyObjectId: agreement.seal.policyObjectId,
    keypair: input.suiKeypair,
  });
  const manifest = JSON.parse(new TextDecoder().decode(plain)) as EvidenceManifest;

  if (evidenceHashOf(manifest).toLowerCase() !== committed?.toLowerCase()) {
    throw Object.assign(new Error("evidence hash mismatch: ciphertext does not match the Arc commitment"), {
      status: 422,
    });
  }

  // The chain is the authority for the policy the verifier signs against; the stored copy is a cache.
  // Read before evaluation: a rubric that no longer hashes to the signed commitment is refused, not
  // settled, which is the whole point of signing it in the first place.
  const onChain = await arc.policyOf(agreement.agreementId).catch(() => null);
  const signedPolicyHash = (onChain?.hash ?? agreement.policyHash) as `0x${string}`;

  // A rubric agreement settles clause by clause; a legacy agreement settles against its single rule.
  // Both paths produce one boolean, so the chain record and the attestation shape never change.
  let rule: RuleEvaluation;
  let clauses: ClauseVerdict[] = [];
  let verdict: EvaluateResult["verdict"];
  if (input.rubric) {
    const evaluation = evaluateRubric({
      rubric: input.rubric,
      evidence: { manifest: manifest as unknown as Record<string, unknown> },
      secrets: input.producerSecrets ?? {},
      expectedPolicyHash: signedPolicyHash,
      model: input.model ?? "deterministic-stub/1",
      agreementId: agreement.agreementId,
      milestoneId,
    });
    clauses = evaluation.clauses;
    verdict = {
      document: evaluation.document,
      hash: verdictDocumentHash(evaluation.document),
      model: evaluation.document.model,
    };
    rule = {
      approved: evaluation.approved,
      conditions: evaluation.clauses.map((clause) => ({
        field: clause.clauseId,
        op: clause.kind,
        expected: clause.threshold,
        actual: clause.met,
        ok: clause.verdict === "PASS",
      })),
      evaluatedAt: evaluation.document.evaluatedAt,
    };
  } else {
    rule = evaluateRule(agreement.rule, manifest);
  }
  const action = rule.approved ? ACTION.APPROVE : ACTION.REJECT;
  const actionSequence = BigInt(await arc.nextSequence(agreement.agreementId));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (input.deadlineSeconds ?? 3600));

  // The id is a commitment to this event's own fields and to the whole history before it, derived
  // the same way the recorder will recompute it from the ExecutionReceipt log. The head comes from
  // the chain logs, not the index, so a lagging poll cannot mint an id the chain history disagrees with.
  const history = deriveHistory(await arc.agreementLogs(agreement.agreementId), {
    observedAt: new Date().toISOString(),
  });
  const previousEventId = headOf(history.envelopes)?.eventId ?? null;
  const eventId = deriveAttestationEventId({
    agreementId: agreement.agreementId,
    milestoneId,
    eventType: rule.approved ? "MILESTONE_VERIFIED" : "MILESTONE_REJECTED",
    actionSequence,
    evidenceCommitment: committed as `0x${string}`,
    previousEventId,
    policyHash: (onChain?.hash ?? agreement.policyHash) as `0x${string}`,
    policyVersion: onChain?.version ?? agreement.policyVersion,
  });

  return {
    milestoneId,
    approved: rule.approved,
    action,
    rule,
    manifest,
    clauses,
    ...(verdict ? { verdict } : {}),
    previousEventId,
    attestation: {
      eventId,
      agreementId: agreement.agreementId,
      milestoneId,
      action,
      evidenceHash: committed as `0x${string}`,
      policyHash: (onChain?.hash ?? agreement.policyHash) as `0x${string}`,
      policyVersion: onChain?.version ?? agreement.policyVersion,
      actionSequence,
      deadline,
    },
    timings: { decryptAndEvaluateMs: Date.now() - started },
  };
}
