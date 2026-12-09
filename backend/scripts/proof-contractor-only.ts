/**
 * Proof: opening the stage and committing evidence both succeed with only the contractor's key
 * present. The evidence sealing/upload is the service's job; the commitment is the payee's signature.
 */
import { existsSync, readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../src/chain/arc.ts";
import { config } from "../src/config.ts";
import { makeCall } from "./proof-shared.ts";

const key = (process.env.CONTRACTOR_PRIVATE_KEY ?? "") as `0x${string}`;
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("set CONTRACTOR_PRIVATE_KEY (and nothing else)");
const payee = privateKeyToAccount(key);
const otherKeys = ["CLIENT_PRIVATE_KEY", "VERIFIER_PRIVATE_KEY"].filter((name) => process.env[name]);
if (otherKeys.length) throw new Error(`this proof must hold only the contractor key, found: ${otherKeys.join(", ")}`);

const agreementId = (process.env.AGREEMENT_ID ?? "") as `0x${string}`;
if (!/^0x[0-9a-fA-F]{64}$/.test(agreementId)) throw new Error("set AGREEMENT_ID to the registered agreement");
const stageId = Number(process.env.STAGE_ID ?? 0);

const registry = (() => {
  const file = `${config.dataDir}/deployment.json`;
  if (process.env.REGISTRY_ADDRESS) return process.env.REGISTRY_ADDRESS as `0x${string}`;
  if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { registry: `0x${string}` }).registry;
  throw new Error("no registry address");
})();

const call = makeCall(process.env.BASE ?? "http://127.0.0.1:4000");
const arc = new ArcClient(registry);

const opened = await arc.openStage(key, agreementId, stageId);

const uploaded = await call<{
  expectedSigner: string;
  evidenceHash: `0x${string}`;
  evidenceExpiresAt: number;
  blobIds: string[];
}>("POST", "/api/evidence/upload", {
  agreementId,
  milestoneId: stageId,
  manifest: {
    version: 1,
    agreementId,
    milestoneId: stageId,
    deliverables: ["proof: contractor-only commit"],
    metrics: { testsPassing: 99 },
    submittedBy: payee.address,
    submittedAt: new Date().toISOString(),
  },
});

if (uploaded.expectedSigner.toLowerCase() !== payee.address.toLowerCase()) {
  throw new Error(`the service expects ${uploaded.expectedSigner} to commit, not ${payee.address}`);
}

const submitted = await arc.submitEvidence(
  key,
  agreementId,
  stageId,
  uploaded.evidenceHash,
  BigInt(uploaded.evidenceExpiresAt),
);
const commit = await call<{ stage: { state: string }; signer: string }>(
  "POST",
  `/api/milestones/${agreementId}:${stageId}/commit`,
  { txHash: submitted.hash },
);

const after = await call<{ milestones: Array<{ state: string; evidenceHash: string }> }>(
  "GET",
  `/api/agreements/${agreementId}`,
);

console.log(
  JSON.stringify(
    {
      proof: "contractor-only evidence commit",
      keyHeld: process.env.CONTRACTOR_PRIVATE_KEY ? "CONTRACTOR_PRIVATE_KEY" : "none",
      otherKeysPresent: otherKeys,
      signer: payee.address,
      openTx: opened.hash,
      blobIds: uploaded.blobIds,
      evidenceHash: uploaded.evidenceHash,
      submitTx: submitted.hash,
      commitSigner: commit.signer,
      indexState: after.milestones[stageId]?.state,
      indexEvidenceHash: after.milestones[stageId]?.evidenceHash,
    },
    null,
    2,
  ),
);
