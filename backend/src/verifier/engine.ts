import { ACTION } from "@mainspring/shared";
import type { AgreementRecord, EvidenceManifest, Rule, RuleEvaluation, SealRef } from "@mainspring/shared";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
/** Verification engine: fetch → decrypt (per-principal) → evaluate → hand back a signable payload. */
import { keccak256, toHex } from "viem";
import type { ArcClient } from "../chain/arc.ts";
import type { SealRegistry } from "../seal/principal.ts";
import type { WalrusStore } from "../walrus/uploader.ts";
import { evaluateRule } from "./rules.ts";

export interface EvaluateDeps {
  arc: ArcClient;
  seal: SealRegistry;
  walrus: WalrusStore;
  /** The principal whose Seal client decrypts. One identity per call — never a shared client. */
  suiAddress: string;
  suiKeypair: Ed25519Keypair;
}

/**
 * Everything the engine needs about the evidence, independent of where the agreement record lives.
 * The API resolves this from its index; an automated verifier resolves it from its committed config
 * and the chain, so both sides run the same decryption, commitment check and rule evaluation.
 */
export interface EvidenceContext {
  agreementId: `0x${string}`;
  milestoneId: number;
  rule: Rule;
  seal: SealRef;
  blobId: string;
  /** Evidence commitment as the chain holds it; the index copy can lag a poll behind. */
  onChainEvidenceHash: `0x${string}`;
  /** Fallback policy when the chain read fails; the chain wins whenever it answers. */
  policy?: { hash: `0x${string}`; version: number };
  deadlineSeconds?: number;
}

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
  /** Preimage for the verifier to sign with its own key. This service never signs it. */
  attestation: AttestationPayload;
  timings: { decryptAndEvaluateMs: number };
}

export function evidenceHashOf(manifest: EvidenceManifest): `0x${string}` {
  return keccak256(toHex(JSON.stringify(manifest)));
}

export async function evaluateCiphertext(context: EvidenceContext, deps: EvaluateDeps): Promise<EvaluateResult> {
  const committed = context.onChainEvidenceHash;
  if (!context.blobId) throw Object.assign(new Error("no evidence blob to read"), { status: 409 });

  const started = Date.now();
  const ciphertext = await deps.walrus.readHttp(context.blobId);
  const plain = await deps.seal.decrypt({
    principalAddress: deps.suiAddress,
    encryptedObject: ciphertext,
    packageId: context.seal.packageId,
    commitment: Buffer.from(context.seal.commitment.replace(/^0x/, ""), "hex"),
    policyObjectId: context.seal.policyObjectId,
    keypair: deps.suiKeypair,
  });
  const manifest = JSON.parse(new TextDecoder().decode(plain)) as EvidenceManifest;

  if (evidenceHashOf(manifest).toLowerCase() !== committed.toLowerCase()) {
    throw Object.assign(new Error("evidence hash mismatch: ciphertext does not match the Arc commitment"), {
      status: 422,
    });
  }

  const rule = evaluateRule(context.rule, manifest);
  const action = rule.approved ? ACTION.APPROVE : ACTION.REJECT;
  // The chain is the authority for the policy the verifier signs against; the declared copy is a claim.
  const onChain = await deps.arc.policyOf(context.agreementId).catch(() => null);
  const actionSequence = BigInt(await deps.arc.nextSequence(context.agreementId));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (context.deadlineSeconds ?? 3600));

  return {
    milestoneId: context.milestoneId,
    approved: rule.approved,
    action,
    rule,
    manifest,
    attestation: {
      eventId: keccak256(toHex(`${context.agreementId}:${context.milestoneId}:${Date.now()}`)),
      agreementId: context.agreementId,
      milestoneId: context.milestoneId,
      action,
      evidenceHash: committed,
      policyHash: (onChain?.hash ?? context.policy?.hash) as `0x${string}`,
      policyVersion: onChain?.version ?? context.policy?.version ?? 0,
      actionSequence,
      deadline,
    },
    timings: { decryptAndEvaluateMs: Date.now() - started },
  };
}

export async function evaluateEvidence(input: EvaluateInput): Promise<EvaluateResult> {
  const { agreement, milestoneId, arc, seal, walrus } = input;
  const milestone = agreement.milestones.find((m) => m.id === milestoneId);
  if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
  if (!milestone.blobId) throw Object.assign(new Error("milestone has no evidence blob"), { status: 409 });
  const committed = (input.onChainEvidenceHash ?? milestone.evidenceHash) as `0x${string}` | null;

  return evaluateCiphertext(
    {
      agreementId: agreement.agreementId,
      milestoneId,
      rule: agreement.rule,
      seal: agreement.seal,
      blobId: milestone.blobId,
      onChainEvidenceHash: committed as `0x${string}`,
      policy: { hash: agreement.policyHash, version: agreement.policyVersion },
      deadlineSeconds: input.deadlineSeconds,
    },
    {
      arc,
      seal,
      walrus,
      suiAddress: input.suiAddress,
      suiKeypair: input.suiKeypair,
    },
  );
}
