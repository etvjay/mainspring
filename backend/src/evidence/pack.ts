/**
 * The document pack: every artifact one agreement is made of, hashed individually and together.
 *
 * The registry commits a single `packHash`. That hash is the door into the rest: each artifact's own
 * hash is inside it, so a reader who holds the pack can prove each document is the one the chain
 * points at, and a reader who holds only the chain hash can tell which artifact changed if any did.
 *
 * Three artifacts, named exactly:
 *   clause    the original natural-language agreement, byte for byte as the payer wrote it
 *   policy    the compiled policy: structured JSON, plus the rule in plain terms
 *   evidence  the proof the payee submitted
 *
 * The hash scheme is a fixed ABI encoding, so it can be recomputed anywhere:
 *
 *   packHash = keccak256(abi.encode(
 *     keccak256("Mainspring/DocumentPack(bytes32 agreementId,bytes32 clauseHash,bytes32 policyHash,bytes32 evidenceHash)"),
 *     agreementId, clauseHash, policyHash, evidenceHash))
 *
 * `policyHash` here is the hash of the *policy document*, not the registry's policy hash: the registry
 * hashes the clause text into its policy commitment, while this one commits the compiled document a
 * reader needs in order to know what the policy meant.
 */
import { encodeAbiParameters, keccak256, toBytes } from "viem";

export const PACK_VERSION = 1;
export const PACK_TYPEHASH = keccak256(
  toBytes("Mainspring/DocumentPack(bytes32 agreementId,bytes32 clauseHash,bytes32 policyHash,bytes32 evidenceHash)"),
);

export const PACK_ARTIFACTS = ["clause", "policy", "evidence"] as const;
export type PackArtifact = (typeof PACK_ARTIFACTS)[number];

export interface PackDocument {
  /** The original clause text, or the compiled policy JSON, or the evidence text. */
  bytes: Uint8Array;
  contentType: string;
  /**
   * True when the parties would not want these bytes public: a **requirement on the storage path**, not
   * a fact about what happened. The storage path must seal these bytes or report that it did not; a
   * record that says "sealed" only because this flag was set is the one overclaim this service cannot
   * ship. `PackArtifactStatus.sealed` is the fact.
   */
  sealRequired: boolean;
}

export interface BuiltPack {
  agreementId: `0x${string}`;
  version: number;
  packHash: `0x${string}`;
  artifacts: Record<PackArtifact, { hash: `0x${string}`; sealRequired: boolean; contentType: string }>;
}

const hashOf = (bytes: Uint8Array): `0x${string}` => keccak256(bytes) as `0x${string}`;

export function buildDocumentPack(args: {
  agreementId: `0x${string}`;
  clause: string;
  policy: unknown;
  evidence: string;
  /** Sealed artifacts are still hashed over their plaintext, so the hash does not depend on the cipher. */
  sealClause?: boolean;
  sealEvidence?: boolean;
}): BuiltPack {
  const documents: Record<PackArtifact, PackDocument> = {
    clause: {
      bytes: toBytes(args.clause),
      contentType: "text/plain; charset=utf-8",
      sealRequired: args.sealClause ?? false,
    },
    policy: {
      bytes: toBytes(JSON.stringify(args.policy)),
      contentType: "application/json",
      sealRequired: false,
    },
    evidence: {
      bytes: toBytes(args.evidence),
      contentType: "text/plain; charset=utf-8",
      sealRequired: args.sealEvidence ?? true,
    },
  };

  const artifacts = Object.fromEntries(
    PACK_ARTIFACTS.map((name) => [
      name,
      {
        hash: hashOf(documents[name].bytes),
        sealRequired: documents[name].sealRequired,
        contentType: documents[name].contentType,
      },
    ]),
  ) as BuiltPack["artifacts"];

  const packHash = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
      [PACK_TYPEHASH, args.agreementId, artifacts.clause.hash, artifacts.policy.hash, artifacts.evidence.hash],
    ),
  ) as `0x${string}`;

  return { agreementId: args.agreementId, version: PACK_VERSION, packHash, artifacts };
}

export function packDocuments(args: {
  clause: string;
  policy: unknown;
  evidence: string;
  sealEvidence?: boolean;
}): Record<PackArtifact, PackDocument> {
  return {
    clause: { bytes: toBytes(args.clause), contentType: "text/plain; charset=utf-8", sealRequired: false },
    policy: { bytes: toBytes(JSON.stringify(args.policy)), contentType: "application/json", sealRequired: false },
    evidence: {
      bytes: toBytes(args.evidence),
      contentType: "text/plain; charset=utf-8",
      sealRequired: args.sealEvidence ?? true,
    },
  };
}
