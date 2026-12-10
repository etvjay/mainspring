/**
 * The committed descriptor for one automated-verifier agreement: which registry, which stage, which
 * rule, and which Seal identity. Everything here is public data. Keys are never in this file — they
 * arrive from repository secrets through the environment.
 */
import { readFileSync } from "node:fs";
import type { Rule } from "@mainspring/shared";
import { type PolicyDocument, policyDocumentHash } from "../../backend/src/policy/document.ts";

export type Hex = `0x${string}`;

export interface AutoVerifyConfig {
  name: string;
  network: { chainId: number; registry: Hex; rpc?: string };
  agreement: {
    id: Hex;
    stage: number;
    /** The Arc address whose signature the registry accepts for this agreement. */
    verifier: Hex;
    /** The Arc address that opens the stage and commits the evidence commitment. */
    contractor: Hex;
  };
  policy: {
    version: number;
    /** keccak256 over the canonical policy document; pinned here and re-derived before signing. */
    hash: Hex;
    rule: Rule;
  };
  seal: { packageId: string; policyObjectId: string; commitment: Hex };
  retention: { termEpochs: number; agreementEnd: number };
  evidence: { paths: string[] };
}

/** A refusal is a decision not to act. It carries a code so CI can tell refusals from crashes. */
export class Refusal extends Error {
  readonly code: string;
  readonly exitCode = 3;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "Refusal";
  }
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function required<T>(value: T | undefined | null, field: string): T {
  if (value === undefined || value === null || value === "") throw new Error(`config: ${field} is required`);
  return value;
}

export function parseConfig(raw: unknown): AutoVerifyConfig {
  const doc = required(raw as AutoVerifyConfig, "document");
  const agreement = required(doc.agreement, "agreement");
  const policy = required(doc.policy, "policy");
  const seal = required(doc.seal, "seal");
  const retention = required(doc.retention, "retention");
  const network = required(doc.network, "network");

  if (!HEX32.test(agreement.id)) throw new Error("config: agreement.id must be a 32-byte hex string");
  if (!ADDRESS.test(agreement.verifier)) throw new Error("config: agreement.verifier must be an address");
  if (!ADDRESS.test(agreement.contractor)) throw new Error("config: agreement.contractor must be an address");
  if (agreement.verifier.toLowerCase() === agreement.contractor.toLowerCase()) {
    throw new Error("config: verifier and contractor must be different addresses");
  }
  if (!Number.isInteger(agreement.stage) || agreement.stage < 0) throw new Error("config: agreement.stage");
  if (!HEX32.test(policy.hash)) throw new Error("config: policy.hash must be a 32-byte hex string");
  if (!policy.rule || (!policy.rule.all && !policy.rule.any)) throw new Error("config: policy.rule is empty");
  if (!HEX32.test(seal.commitment)) throw new Error("config: seal.commitment must be a 32-byte hex string");
  if (!Number.isInteger(retention.termEpochs) || retention.termEpochs < 1 || retention.termEpochs > 53) {
    throw new Error("config: retention.termEpochs must be 1..53");
  }
  if (!Number.isInteger(retention.agreementEnd) || retention.agreementEnd <= 0) {
    throw new Error("config: retention.agreementEnd must be unix seconds");
  }
  if (!Array.isArray(doc.evidence?.paths) || doc.evidence.paths.length === 0) {
    throw new Error("config: evidence.paths must name at least one path");
  }

  return {
    name: String(doc.name ?? "auto-verify"),
    network: { chainId: Number(network.chainId), registry: network.registry, rpc: network.rpc },
    agreement: {
      id: agreement.id,
      stage: agreement.stage,
      verifier: agreement.verifier,
      contractor: agreement.contractor,
    },
    policy: { version: policy.version, hash: policy.hash, rule: policy.rule },
    seal: { packageId: seal.packageId, policyObjectId: seal.policyObjectId, commitment: seal.commitment },
    retention: { termEpochs: retention.termEpochs, agreementEnd: retention.agreementEnd },
    evidence: { paths: doc.evidence.paths },
  };
}

export function loadConfig(path: string): AutoVerifyConfig {
  return parseConfig(JSON.parse(readFileSync(path, "utf8")));
}

export function policyDocument(config: AutoVerifyConfig): PolicyDocument {
  return { version: config.policy.version, registry: config.network.registry, rule: config.policy.rule };
}

/**
 * The pinned hash must commit to the document beside it. Without this check the `policy.hash` field
 * would be a label a careless edit could leave pointing at an older rule.
 */
export function assertPolicyDocumentMatches(config: AutoVerifyConfig): void {
  const derived = policyDocumentHash(policyDocument(config));
  if (derived.toLowerCase() !== config.policy.hash.toLowerCase()) {
    throw new Refusal(
      "policy_document_mismatch",
      `the pinned policy.hash ${config.policy.hash} does not commit to the rule in this config (derived ${derived})`,
    );
  }
}
