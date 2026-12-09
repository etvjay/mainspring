import { keccak256, toBytes } from "viem";
import { eip712Domain, type HexAddress } from "./chain.js";
import type { RegistryAttestation } from "./types.js";

/**
 * Field order is the contract's Attestation struct. The deployed registry's
 * ATTESTATION_TYPEHASH must equal keccak256(ATTESTATION_TYPE_SIGNATURE);
 * packages/shared/src/eip712.test.ts fails loudly if it does not.
 */
export const ATTESTATION_FIELDS = [
  { name: "eventId", type: "bytes32" },
  { name: "agreementId", type: "bytes32" },
  { name: "milestoneId", type: "uint32" },
  { name: "action", type: "uint8" },
  { name: "evidenceHash", type: "bytes32" },
  { name: "actionSequence", type: "uint64" },
  { name: "deadline", type: "uint64" },
] as const;

export const ATTESTATION_TYPE_SIGNATURE = `Attestation(${ATTESTATION_FIELDS.map(
  (field) => `${field.type} ${field.name}`,
).join(",")})`;

export const ATTESTATION_TYPEHASH = keccak256(toBytes(ATTESTATION_TYPE_SIGNATURE));

export const ATTESTATION_TYPES = {
  Attestation: ATTESTATION_FIELDS,
} as const;

export const ATTESTATION_PRIMARY_TYPE = "Attestation" as const;

export const verdictCode = (verdict: "APPROVE" | "REJECT"): 1 | 2 => (verdict === "APPROVE" ? 1 : 2);

export function attestationTypedData(payload: RegistryAttestation, verifyingContract: HexAddress | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: ATTESTATION_TYPES,
    primaryType: ATTESTATION_PRIMARY_TYPE,
    message: payload,
  };
}
