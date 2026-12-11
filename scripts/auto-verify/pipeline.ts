/**
 * The unattended part of the loop: commit evidence, evaluate it, sign, attest.
 *
 * Every refusal here is a decision not to act, and every guard exists because acting wrongly is
 * worse than not acting: a second attestation cannot be undone, and an attestation that signs a
 * policy the chain does not carry is a lie with a receipt. The pipeline therefore reads the chain as
 * the authority at each step, and stops at the first disagreement.
 */
import type { EvidenceManifest, RuleEvaluation } from "@mainspring/shared";
import { ACTION, ATTESTATION_TYPES, eip712Domain } from "@mainspring/shared";
import { type TypedDataDefinition, hashTypedData, recoverTypedDataAddress } from "viem";
import type { EvaluateResult } from "../../backend/src/verifier/engine.ts";
import { evaluateRule } from "../../backend/src/verifier/rules.ts";
import { type AutoVerifyConfig, Refusal, assertPolicyDocumentMatches } from "./config.ts";
import type { WalrusWrite } from "./walrus.ts";

export type Hex = `0x${string}`;

export const STAGE = { NONE: 0, LOCKED: 1, OPEN: 2, SUBMITTED: 3, SETTLED: 4, REJECTED: 5 } as const;
export const STAGE_NAME: Record<number, string> = {
  0: "NONE",
  1: "LOCKED",
  2: "OPEN",
  3: "SUBMITTED",
  4: "SETTLED",
  5: "REJECTED",
};

export interface TxResult {
  hash: Hex;
  gasUsed?: number;
}

export interface ChainPort {
  agreement(id: Hex): Promise<{ verifier: Hex; active: boolean }>;
  policy(id: Hex): Promise<{ hash: Hex; version: number }>;
  stage(id: Hex, stage: number): Promise<{ state: number; evidenceHash: Hex }>;
  nextSequence(id: Hex): Promise<bigint>;
  submitEvidence(args: {
    agreementId: Hex;
    stage: number;
    evidenceHash: Hex;
    evidenceExpiresAt: number;
  }): Promise<TxResult>;
  attest(payload: EvaluateResult["attestation"], signature: Hex): Promise<TxResult>;
}

export interface Signer {
  address: Hex;
  signTypedData(typed: TypedDataDefinition): Promise<Hex>;
}

export interface PublishedEvidence {
  blobId: string;
  evidenceHash: Hex;
  evidenceExpiresAt: number;
  bytes: number;
  ciphertextBytes: number;
  write: WalrusWrite;
}

export interface PipelineDeps {
  chain: ChainPort;
  /** Seal the manifest, publish the ciphertext, and return the expiry the registry will accept. */
  publish(manifest: EvidenceManifest): Promise<PublishedEvidence>;
  /** Fetch, decrypt, check the commitment against the chain, evaluate the rule, build the payload. */
  evaluate(args: { blobId: string; onChainEvidenceHash: Hex }): Promise<EvaluateResult>;
  signer: Signer;
  /** The contractor whose key commits evidence; only its address is needed here. */
  registrar: { address: Hex };
  now(): number;
  log(event: Record<string, unknown>): void;
}

export interface RunInput {
  config: AutoVerifyConfig;
  manifest: EvidenceManifest;
  dryRun: boolean;
  /** A blob committed by an earlier run of this same evidence, for recovery after a crash. */
  resumeBlobId?: string;
}

export interface RunSummary {
  outcome: "noop" | "preview" | "attested";
  reason?: string;
  stage: { before: number; beforeName: string; after: number; afterName: string };
  action?: number;
  verdict?: RuleEvaluation;
  evidence?: Omit<PublishedEvidence, "write"> & { write: WalrusWrite };
  attestation?: {
    eventId: Hex;
    actionSequence: string;
    deadline: string;
    policyHash: Hex;
    policyVersion: number;
    digest: Hex;
    signature?: Hex;
  };
  txs: Array<{ step: string; hash: Hex; gasUsed?: number }>;
}

function refuse(code: string, message: string): never {
  throw new Refusal(code, message);
}

/** The typed data the registry verifies, built once so signing and recovery cannot disagree. */
export function attestationTypedData(
  config: AutoVerifyConfig,
  payload: EvaluateResult["attestation"],
): TypedDataDefinition {
  return {
    domain: eip712Domain(config.network.registry),
    types: ATTESTATION_TYPES,
    primaryType: "EventAttestation",
    message: { ...payload } as Record<string, unknown>,
  };
}

/** The payload is signed exactly as the registry hashes it; this digest is the preimage of `attest`. */
export function attestationDigest(config: AutoVerifyConfig, payload: EvaluateResult["attestation"]): Hex {
  return hashTypedData(attestationTypedData(config, payload));
}

export async function runAutoVerify(input: RunInput, deps: PipelineDeps): Promise<RunSummary> {
  const { config, manifest, dryRun } = input;
  const txs: RunSummary["txs"] = [];
  const stageId = config.agreement.stage;

  // 0. The config must commit to its own rule before it may be compared with anything on chain.
  assertPolicyDocumentMatches(config);

  // 1. The agreement must exist, be live, and name the keys this run holds.
  const agreement = await deps.chain.agreement(config.agreement.id);
  if (!agreement.active) refuse("agreement_inactive", "the registry has no active agreement under that id");
  if (agreement.verifier.toLowerCase() !== deps.signer.address.toLowerCase()) {
    refuse(
      "signer_not_verifier",
      `the agreement's verifier is ${agreement.verifier}, but the key in this run is ${deps.signer.address}`,
    );
  }
  if (deps.registrar.address.toLowerCase() !== config.agreement.contractor.toLowerCase()) {
    refuse(
      "registrar_not_contractor",
      `the agreement's contractor is ${config.agreement.contractor}, but the key in this run is ${deps.registrar.address}`,
    );
  }

  // 2. The chain is the authority for the policy; a different hash or version is a different policy.
  const chainPolicy = await deps.chain.policy(config.agreement.id);
  if (chainPolicy.hash.toLowerCase() !== config.policy.hash.toLowerCase()) {
    refuse(
      "policy_hash_mismatch",
      `chain policyHash ${chainPolicy.hash} != declared ${config.policy.hash}; this verifier does not attest another policy`,
    );
  }
  if (chainPolicy.version !== config.policy.version) {
    refuse(
      "policy_version_mismatch",
      `chain policyVersion ${chainPolicy.version} != declared ${config.policy.version}`,
    );
  }

  const before = await deps.chain.stage(config.agreement.id, stageId);

  // 3. Idempotency, first form: a terminal stage means an earlier run already did the work.
  if (before.state === STAGE.SETTLED || before.state === STAGE.REJECTED) {
    deps.log({ event: "noop", stage: STAGE_NAME[before.state], reason: "stage is already terminal" });
    return {
      outcome: "noop",
      reason: `stage ${stageId} is already ${STAGE_NAME[before.state]}`,
      stage: {
        before: before.state,
        beforeName: STAGE_NAME[before.state] ?? String(before.state),
        after: before.state,
        afterName: STAGE_NAME[before.state] ?? String(before.state),
      },
      txs,
    };
  }
  if (before.state === STAGE.LOCKED || before.state === STAGE.NONE) {
    refuse(
      "stage_not_open",
      `stage ${stageId} is ${STAGE_NAME[before.state]}; the contractor must open it before evidence can be committed`,
    );
  }

  if (dryRun) {
    return preview(input, deps, before.state, txs);
  }

  // 4. Commit evidence if this stage has none yet, or reuse the committed blob on a recovery run.
  let published: PublishedEvidence | null = null;
  let blobId = input.resumeBlobId;
  if (before.state === STAGE.OPEN) {
    published = await deps.publish(manifest);
    deps.log({
      event: "publish",
      blobId: published.blobId,
      evidenceHash: published.evidenceHash,
      bytes: published.bytes,
      ciphertextBytes: published.ciphertextBytes,
      evidenceExpiresAt: published.evidenceExpiresAt,
    });
    const submitted = await deps.chain.submitEvidence({
      agreementId: config.agreement.id,
      stage: stageId,
      evidenceHash: published.evidenceHash,
      evidenceExpiresAt: published.evidenceExpiresAt,
    });
    txs.push({ step: "submitEvidence", hash: submitted.hash, gasUsed: submitted.gasUsed });
    deps.log({ event: "submitEvidence", tx: submitted.hash, gasUsed: submitted.gasUsed });
    blobId = published.blobId;
  } else if (!blobId) {
    // The chain stores only the commitment, so a resume needs the blob id from the run that wrote it.
    refuse(
      "evidence_unavailable",
      `stage ${stageId} is SUBMITTED but this run has no blob id to read; pass --resume-blob <id> from the earlier run`,
    );
  }

  const committed = await deps.chain.stage(config.agreement.id, stageId);
  if (committed.state !== STAGE.SUBMITTED) {
    refuse(
      "evidence_not_committed",
      `stage ${stageId} is ${STAGE_NAME[committed.state]} after commit, expected SUBMITTED`,
    );
  }
  if (published && committed.evidenceHash.toLowerCase() !== published.evidenceHash.toLowerCase()) {
    refuse(
      "evidence_hash_mismatch",
      `the chain holds ${committed.evidenceHash}, this run published ${published.evidenceHash}`,
    );
  }

  // 5. Evaluate. The engine refuses if the decrypted manifest does not hash to the chain commitment.
  const evaluated = await deps.evaluate({
    blobId: blobId as string,
    onChainEvidenceHash: committed.evidenceHash,
  });
  deps.log({ event: "evaluate", approved: evaluated.approved, conditions: evaluated.rule.conditions });

  // 6. Guards on the exact bytes about to be signed.
  const payload = evaluated.attestation;
  if (payload.evidenceHash.toLowerCase() !== committed.evidenceHash.toLowerCase()) {
    refuse("evidence_hash_mismatch", "the payload would sign an evidence hash the chain does not hold");
  }
  if (payload.policyHash.toLowerCase() !== config.policy.hash.toLowerCase()) {
    refuse("policy_hash_mismatch", "the payload would sign a policy hash this verifier does not hold");
  }
  if (payload.policyVersion !== config.policy.version) {
    refuse("policy_version_mismatch", "the payload would sign a policy version this verifier does not hold");
  }
  if (payload.milestoneId !== stageId) refuse("stage_mismatch", "the payload names another stage");
  if (payload.action !== ACTION.APPROVE && payload.action !== ACTION.REJECT) {
    refuse("bad_action", `the payload carries action ${payload.action}, which the registry rejects`);
  }
  const nextSequence = await deps.chain.nextSequence(config.agreement.id);
  if (BigInt(payload.actionSequence) !== nextSequence) {
    refuse(
      "sequence_moved",
      `the payload carries actionSequence ${payload.actionSequence}, the chain expects ${nextSequence}; re-run to re-read it`,
    );
  }
  if (BigInt(payload.deadline) <= BigInt(Math.floor(deps.now() / 1000))) {
    refuse("deadline_passed", `the payload deadline ${payload.deadline} is not in the future`);
  }

  const digest = attestationDigest(config, payload);
  const typed = attestationTypedData(config, payload);
  const signature = await deps.signer.signTypedData(typed);
  const recovered = await recoverTypedDataAddress({ ...typed, signature });
  if (recovered.toLowerCase() !== config.agreement.verifier.toLowerCase()) {
    refuse("signature_recovered_elsewhere", `the signature recovers to ${recovered}, not the agreement verifier`);
  }

  // 7. Attest, then read the stage back: a receipt is the only proof the attestation landed.
  const attested = await deps.chain.attest(payload, signature);
  txs.push({ step: "attest", hash: attested.hash, gasUsed: attested.gasUsed });
  deps.log({
    event: "attest",
    tx: attested.hash,
    action: payload.action,
    actionSequence: payload.actionSequence.toString(),
  });

  const after = await deps.chain.stage(config.agreement.id, stageId);
  const expected = payload.action === ACTION.APPROVE ? STAGE.SETTLED : STAGE.REJECTED;
  if (after.state !== expected) {
    throw new Error(
      `attest tx ${attested.hash} landed but stage ${stageId} is ${STAGE_NAME[after.state]}, expected ${STAGE_NAME[expected]}`,
    );
  }

  return {
    outcome: "attested",
    stage: {
      before: before.state,
      beforeName: STAGE_NAME[before.state] ?? String(before.state),
      after: after.state,
      afterName: STAGE_NAME[after.state] ?? String(after.state),
    },
    action: payload.action,
    verdict: evaluated.rule,
    evidence: published ?? undefined,
    attestation: {
      eventId: payload.eventId,
      actionSequence: payload.actionSequence.toString(),
      deadline: payload.deadline.toString(),
      policyHash: payload.policyHash,
      policyVersion: payload.policyVersion,
      digest,
      signature,
    },
    txs,
  };
}

/**
 * Dry run: build and evaluate without signing, submitting or uploading. When evidence is already
 * committed the rule runs against the real ciphertext and the real chain commitment; otherwise the
 * rule runs against the manifest and the payload is a preview with `signature` absent.
 */
async function preview(
  input: RunInput,
  deps: PipelineDeps,
  stageState: number,
  txs: RunSummary["txs"],
): Promise<RunSummary> {
  const { config, manifest } = input;
  const stageId = config.agreement.stage;
  const summary: RunSummary = {
    outcome: "preview",
    reason: input.dryRun ? "dry run: nothing was signed, submitted or uploaded" : undefined,
    stage: {
      before: stageState,
      beforeName: STAGE_NAME[stageState] ?? String(stageState),
      after: stageState,
      afterName: STAGE_NAME[stageState] ?? String(stageState),
    },
    txs,
  };

  if (stageState === STAGE.SUBMITTED && input.resumeBlobId) {
    const committed = await deps.chain.stage(config.agreement.id, stageId);
    const evaluated = await deps.evaluate({
      blobId: input.resumeBlobId,
      onChainEvidenceHash: committed.evidenceHash,
    });
    return {
      ...summary,
      action: evaluated.action,
      verdict: evaluated.rule,
      attestation: {
        eventId: evaluated.attestation.eventId,
        actionSequence: evaluated.attestation.actionSequence.toString(),
        deadline: evaluated.attestation.deadline.toString(),
        policyHash: evaluated.attestation.policyHash,
        policyVersion: evaluated.attestation.policyVersion,
        digest: attestationDigest(config, evaluated.attestation),
      },
    };
  }

  const verdict = evaluateRule(config.policy.rule, manifest);
  const chainPolicy = await deps.chain.policy(config.agreement.id);
  const actionSequence = await deps.chain.nextSequence(config.agreement.id);
  const payload = {
    eventId: `0x${"0".repeat(64)}` as Hex,
    agreementId: config.agreement.id,
    milestoneId: stageId,
    action: verdict.approved ? ACTION.APPROVE : ACTION.REJECT,
    evidenceHash: `0x${"0".repeat(64)}` as Hex,
    policyHash: chainPolicy.hash,
    policyVersion: chainPolicy.version,
    actionSequence,
    deadline: BigInt(Math.floor(deps.now() / 1000) + 3600),
  };
  return {
    ...summary,
    action: payload.action,
    verdict,
    attestation: {
      eventId: payload.eventId,
      actionSequence: payload.actionSequence.toString(),
      deadline: payload.deadline.toString(),
      policyHash: payload.policyHash,
      policyVersion: payload.policyVersion,
      digest: attestationDigest(config, payload),
    },
  };
}
