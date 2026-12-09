import { ACTION } from "@mainspring/shared";
import type { AgreementRecord, EvidenceManifest, RuleEvaluation } from "@mainspring/shared";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
/** Verification engine: fetch → decrypt (per-principal) → evaluate → attest. */
import { keccak256, toHex } from "viem";
import type { ArcClient } from "../chain/arc.ts";
import type { SealRegistry } from "../seal/principal.ts";
import type { WalrusStore } from "../walrus/uploader.ts";
import { evaluateRule } from "./rules.ts";

export interface VerifyInput {
  agreement: AgreementRecord;
  milestoneId: number;
  arc: ArcClient;
  seal: SealRegistry;
  walrus: WalrusStore;
  verifierKey: `0x${string}`;
  suiAddress: string;
  suiKeypair: Ed25519Keypair;
  deadlineSeconds?: number;
  submit?: boolean;
}

export interface VerifyResult {
  milestoneId: number;
  approved: boolean;
  action: number;
  rule: RuleEvaluation;
  manifest: EvidenceManifest;
  timings: { decryptAndEvaluateMs: number };
  attestation?: { eventId: `0x${string}`; txHash: string; gasUsed: number; actionSequence: number };
}

export function evidenceHashOf(manifest: EvidenceManifest): `0x${string}` {
  return keccak256(toHex(JSON.stringify(manifest)));
}

export async function verifyMilestone(input: VerifyInput): Promise<VerifyResult> {
  const { agreement, milestoneId, arc, seal, walrus } = input;
  const milestone = agreement.milestones.find((m) => m.id === milestoneId);
  if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
  if (milestone.state !== "SUBMITTED")
    throw Object.assign(new Error(`milestone is ${milestone.state}`), { status: 409 });
  if (!milestone.blobId) throw Object.assign(new Error("milestone has no evidence blob"), { status: 409 });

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

  if (evidenceHashOf(manifest).toLowerCase() !== milestone.evidenceHash?.toLowerCase()) {
    throw Object.assign(new Error("evidence hash mismatch: ciphertext does not match the Arc commitment"), {
      status: 422,
    });
  }

  const rule = evaluateRule(agreement.rule, manifest);
  const action = rule.approved ? ACTION.APPROVE : ACTION.REJECT;
  const result: VerifyResult = {
    milestoneId,
    approved: rule.approved,
    action,
    rule,
    manifest,
    timings: { decryptAndEvaluateMs: Date.now() - started },
  };
  if (input.submit === false) return result;

  const eventId = keccak256(toHex(`${agreement.agreementId}:${milestoneId}:${Date.now()}`));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (input.deadlineSeconds ?? 3600));
  const tx = await arc.attest(input.verifierKey, {
    eventId,
    agreementId: agreement.agreementId,
    milestoneId,
    action,
    evidenceHash: milestone.evidenceHash as `0x${string}`,
    deadline,
  });
  return {
    ...result,
    attestation: {
      eventId,
      txHash: tx.hash,
      gasUsed: tx.gasUsed,
      actionSequence: Number(tx.actionSequence),
    },
  };
}
