import { encodeAbiParameters, keccak256, toBytes } from "viem";
/**
 * The document pack hash scheme is a fixed encoding, so these tests pin the exact bytes: a reader
 * who has the chain value and the three artifacts must be able to recompute it, and any change to the
 * scheme has to fail here first.
 */
import { describe, expect, it } from "vitest";
import { PACK_ARTIFACTS, PACK_TYPEHASH, buildDocumentPack, packDocuments } from "../src/evidence/pack.js";

const AGREEMENT = `0x${"ab".repeat(32)}` as `0x${string}`;
const clause = "The work is complete when the staging link loads and the form fits on one screen.";
const evidence = "Staging link delivered; the form fits at 390px.";
const policy = { version: 1, plainRule: "the juror grades the evidence against the clause" };

describe("the document pack", () => {
  const built = buildDocumentPack({ agreementId: AGREEMENT, clause, policy, evidence });

  it("names the three artifacts, and which ones need sealing", () => {
    expect(PACK_ARTIFACTS).toEqual(["clause", "policy", "evidence"]);
    expect(built.artifacts.clause.sealRequired).toBe(false);
    expect(built.artifacts.policy.sealRequired).toBe(false);
    // The evidence must be sealed before storage; whether it was is reported by the storage path.
    expect(built.artifacts.evidence.sealRequired).toBe(true);
  });

  it("hashes each artifact over its own bytes", () => {
    expect(built.artifacts.clause.hash).toBe(keccak256(toBytes(clause)));
    expect(built.artifacts.policy.hash).toBe(keccak256(toBytes(JSON.stringify(policy))));
    expect(built.artifacts.evidence.hash).toBe(keccak256(toBytes(evidence)));
  });

  it("folds the artifact hashes into one pack hash a reader can recompute", () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
        [
          PACK_TYPEHASH,
          AGREEMENT,
          built.artifacts.clause.hash,
          built.artifacts.policy.hash,
          built.artifacts.evidence.hash,
        ],
      ),
    );
    expect(built.packHash).toBe(expected);
    expect(PACK_TYPEHASH).toBe(
      keccak256(
        toBytes(
          "Mainspring/DocumentPack(bytes32 agreementId,bytes32 clauseHash,bytes32 policyHash,bytes32 evidenceHash)",
        ),
      ),
    );
  });

  it("changes the pack hash when any one artifact changes", () => {
    const other = buildDocumentPack({ agreementId: AGREEMENT, clause: `${clause} Extra.`, policy, evidence });
    expect(other.packHash).not.toBe(built.packHash);
    expect(other.artifacts.evidence.hash).toBe(built.artifacts.evidence.hash);
  });

  it("binds the pack to one agreement", () => {
    const other = buildDocumentPack({
      agreementId: `0x${"cd".repeat(32)}` as `0x${string}`,
      clause,
      policy,
      evidence,
    });
    expect(other.packHash).not.toBe(built.packHash);
  });

  it("hands the storer the exact bytes it hashed", () => {
    const documents = packDocuments({ clause, policy, evidence });
    expect(Buffer.from(documents.clause.bytes).toString("utf8")).toBe(clause);
    expect(documents.policy.contentType).toBe("application/json");
    expect(documents.evidence.sealRequired).toBe(true);
  });
});
