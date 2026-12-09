import { describe, expect, it } from "vitest";
import { concat, encodeAbiParameters, hashTypedData, keccak256, toBytes, type Hex } from "viem";
import { attestationTypedData } from "./eip712";
import { ARC_CHAIN_ID, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, eip712Domain } from "./chain";
import type { AttestationPayload } from "./types";

const VERIFYING_CONTRACT = "0x00000000000000000000000000000000000000aa" as const;

const payload: AttestationPayload = {
  agreementId: `0x${"11".repeat(32)}`,
  milestoneId: `0x${"22".repeat(32)}`,
  evidenceCommitment: `0x${"33".repeat(32)}`,
  evidenceExpiryEpoch: 151n,
  verdict: 1,
  reason: "fix verification incomplete",
  nonce: 7n,
};

const DOMAIN_TYPE =
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";
const ATTESTATION_TYPE =
  "Attestation(bytes32 agreementId,bytes32 milestoneId,bytes32 evidenceCommitment,uint64 evidenceExpiryEpoch,uint8 verdict,string reason,uint256 nonce)";

/** Independent of viem's hashTypedData: keccak(0x1901 ‖ domainSeparator ‖ structHash). */
function contractDigest(
  message: AttestationPayload,
  domain: { name: string; version: string; chainId: number; verifyingContract: Hex },
): Hex {
  const domainSeparator = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        keccak256(toBytes(DOMAIN_TYPE)),
        keccak256(toBytes(domain.name)),
        keccak256(toBytes(domain.version)),
        BigInt(domain.chainId),
        domain.verifyingContract,
      ],
    ),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint64" },
        { type: "uint8" },
        { type: "bytes32" },
        { type: "uint256" },
      ],
      [
        keccak256(toBytes(ATTESTATION_TYPE)),
        message.agreementId,
        message.milestoneId,
        message.evidenceCommitment,
        message.evidenceExpiryEpoch,
        message.verdict,
        keccak256(toBytes(message.reason)),
        message.nonce,
      ],
    ),
  );
  return keccak256(concat(["0x1901", domainSeparator, structHash]));
}

describe("attestation digest", () => {
  it("pins the domain name to the protocol, not the contract", () => {
    expect(EIP712_DOMAIN_NAME).toBe("ReactiveEventProtocol");
    expect(EIP712_DOMAIN_VERSION).toBe("1");
    expect(ARC_CHAIN_ID).toBe(5042002);
  });

  it("matches a domainSeparator computed independently from the contract's domain", () => {
    const typed = attestationTypedData(payload, VERIFYING_CONTRACT);
    expect(hashTypedData(typed)).toBe(contractDigest(payload, eip712Domain(VERIFYING_CONTRACT)));
  });

  it("matches the committed fixture digest", () => {
    const typed = attestationTypedData(payload, VERIFYING_CONTRACT);
    expect(hashTypedData(typed)).toBe(
      "0x7cefa45c0df1363a9a5d1021a44d7d2fcbc8a2078c868350ec21231786871d77",
    );
  });

  it("changes when the domain name changes", () => {
    const typed = attestationTypedData(payload, VERIFYING_CONTRACT);
    const wrong = {
      ...typed,
      domain: { ...typed.domain, name: "SomeOtherRegistry" },
    };
    expect(hashTypedData(wrong)).not.toBe(hashTypedData(typed));
  });
});
