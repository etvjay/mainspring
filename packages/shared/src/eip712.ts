import { eip712Domain, type HexAddress } from "./chain.js";
import type { AttestationPayload, Verdict } from "./types.js";

export const ATTESTATION_TYPES = {
  Attestation: [
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "bytes32" },
    { name: "evidenceCommitment", type: "bytes32" },
    { name: "evidenceExpiryEpoch", type: "uint64" },
    { name: "verdict", type: "uint8" },
    { name: "reason", type: "string" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export const ATTESTATION_PRIMARY_TYPE = "Attestation" as const;

export const verdictCode = (verdict: Verdict): 1 | 2 => (verdict === "APPROVE" ? 1 : 2);

export function attestationTypedData(payload: AttestationPayload, verifyingContract: HexAddress | "") {
  return {
    domain: eip712Domain(verifyingContract),
    types: ATTESTATION_TYPES,
    primaryType: ATTESTATION_PRIMARY_TYPE,
    message: payload,
  };
}
