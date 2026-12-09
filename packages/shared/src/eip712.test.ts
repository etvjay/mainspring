import { describe, expect, it } from "vitest";
import { concat, encodeAbiParameters, hashTypedData, keccak256, toBytes, type Hex } from "viem";
import { ATTESTATION_TYPEHASH, attestationTypedData } from "./eip712";
import { ARC_CHAIN_ID, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, eip712Domain } from "./chain";
import type { RegistryAttestation } from "./types";

const VERIFYING_CONTRACT = "0x00000000000000000000000000000000000000aa" as const;

const payload: RegistryAttestation = {
  eventId: `0x${"44".repeat(32)}`,
  agreementId: `0x${"11".repeat(32)}`,
  milestoneId: 1,
  action: 1,
  evidenceHash: `0x${"33".repeat(32)}`,
  actionSequence: 7n,
  deadline: 1_800_000_000n,
};

const DOMAIN_TYPE =
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";
const ATTESTATION_TYPE =
  "Attestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,uint64 actionSequence,uint64 deadline)";

/** Independent of viem's hashTypedData: keccak(0x1901 ‖ domainSeparator ‖ structHash). */
function contractDigest(
  message: RegistryAttestation,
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
        { type: "uint32" },
        { type: "uint8" },
        { type: "bytes32" },
        { type: "uint64" },
        { type: "uint64" },
      ],
      [
        keccak256(toBytes(ATTESTATION_TYPE)),
        message.eventId,
        message.agreementId,
        message.milestoneId,
        message.action,
        message.evidenceHash,
        message.actionSequence,
        message.deadline,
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
      "0xeb684d468b97a40a36ac4ee8745262b3db4ddb0bdd20540ba6246f4f7bdcff73",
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

  it("pins the attestation typehash the contract must expose", () => {
    expect(ATTESTATION_TYPEHASH).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
