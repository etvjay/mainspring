// Verification engine: fetch → decrypt (per-principal) → evaluate → attest.
import { evidenceHashOf, evaluateRule } from "../evidence/manifest.mjs";
import { eventIdOf } from "../chain/arc.mjs";

export async function verifyMilestone({ agreement, milestoneId, arc, seal, walrus, verifier, suiKeypair, deadlineSeconds = 3600, submit = true }) {
  const milestone = agreement.milestones.find((m) => m.id === milestoneId);
  if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
  if (milestone.state !== "SUBMITTED") throw Object.assign(new Error(`milestone is ${milestone.state}`), { status: 409 });

  const started = Date.now();
  const ciphertext = await walrus.readHttp(milestone.blobId);
  const plain = await seal.decrypt({
    principalAddress: verifier.suiAddress,
    encryptedObject: new Uint8Array(ciphertext),
    packageId: agreement.seal.packageId,
    commitment: Buffer.from(agreement.seal.commitment.replace(/^0x/, ""), "hex"),
    policyObjectId: agreement.seal.policyObjectId,
    keypair: suiKeypair,
  });
  const manifest = JSON.parse(new TextDecoder().decode(plain));
  const recomputed = evidenceHashOf(manifest);
  if (recomputed.toLowerCase() !== milestone.evidenceHash.toLowerCase()) {
    throw Object.assign(new Error("evidence hash mismatch: ciphertext does not match the commitment on Arc"), { status: 422 });
  }
  const rule = evaluateRule(agreement.rule, manifest);
  const action = rule.approved ? 1 : 2;

  const result = {
    milestoneId,
    approved: rule.approved,
    action,
    rule,
    manifest,
    timings: { decryptAndEvaluateMs: Date.now() - started },
  };
  if (!submit) return result;

  const eventId = eventIdOf(`${agreement.agreementId}:${milestoneId}:${Date.now()}`);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + deadlineSeconds);
  const tx = await arc.attest(verifier.privateKey, { eventId, agreementId: agreement.agreementId, milestoneId, action, evidenceHash: milestone.evidenceHash, deadline });
  return { ...result, attestation: { eventId, txHash: tx.hash, gasUsed: tx.gasUsed, actionSequence: Number(tx.actionSequence) } };
}
