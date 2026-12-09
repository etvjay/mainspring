/**
 * Pinned EIP-712 fixtures. The digest is computed two independent ways — viem's hashTypedData and
 * the manual 0x1901 ‖ domainSeparator ‖ structHash construction — and compared to a constant, so a
 * type-string drift fails here instead of reverting an attestation on chain (guardrail rule 3).
 */
import {
  AGREEMENT_TERMS_TYPEHASH,
  AGREEMENT_TERMS_TYPE_STRING,
  ATTESTATION_TYPEHASH,
  ATTESTATION_TYPES,
  ATTESTATION_TYPE_STRING,
  DOMAIN_TYPEHASH,
  DOMAIN_TYPE_STRING,
  eip712Domain,
} from "@mainspring/shared";
import { type Hex, encodeAbiParameters, hashTypedData, keccak256, parseAbiParameters, stringToHex } from "viem";
import { describe, expect, it } from "vitest";

const REGISTRY = "0xe061688ea455d9b13801f7b52b99407d9514ad62" as Hex;
const ONCHAIN_DOMAIN_SEPARATOR = "0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5";

const MESSAGE = {
  eventId: "0x9f1d6f0a5f3f4b0e7d5f8e1c2b3a4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e" as Hex,
  agreementId: "0x93a96cd97a13b7647f32b08cf2b30ce7454eec3f46890c37b33b1fca778d63f7" as Hex,
  milestoneId: 0,
  action: 1,
  evidenceHash: "0x6a2b6e6b1e0b3b1f4d5c8a7e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9012345" as Hex,
  policyHash: keccak256(stringToHex("0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0:v1")),
  policyVersion: 1,
  actionSequence: 2n,
  deadline: 1_796_800_000n,
};

describe("eip712 fixtures", () => {
  it("publishes type strings that hash to the contract constants", () => {
    expect(keccak256(stringToHex(ATTESTATION_TYPE_STRING))).toBe(ATTESTATION_TYPEHASH);
    expect(ATTESTATION_TYPEHASH).toBe("0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984");
    expect(keccak256(stringToHex(AGREEMENT_TERMS_TYPE_STRING))).toBe(AGREEMENT_TERMS_TYPEHASH);
    expect(AGREEMENT_TERMS_TYPEHASH).toBe("0xea5b4f10a95fe65661c73de97a56cb81020ac8dac43cf70d9353d6063af6d2c0");
    expect(keccak256(stringToHex(DOMAIN_TYPE_STRING))).toBe(DOMAIN_TYPEHASH);
  });

  it("derives the deployed domain separator", () => {
    const domain = eip712Domain(REGISTRY);
    const separator = keccak256(
      encodeAbiParameters(parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"), [
        DOMAIN_TYPEHASH,
        keccak256(stringToHex(domain.name)),
        keccak256(stringToHex(domain.version)),
        BigInt(domain.chainId),
        REGISTRY,
      ]),
    );
    expect(separator).toBe(ONCHAIN_DOMAIN_SEPARATOR);
  });

  it("computes one pinned attestation digest two independent ways", () => {
    const viaViem = hashTypedData({
      domain: eip712Domain(REGISTRY),
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation",
      message: MESSAGE,
    });
    const structHash = keccak256(
      encodeAbiParameters(
        parseAbiParameters("bytes32, bytes32, bytes32, uint32, uint8, bytes32, bytes32, uint32, uint64, uint64"),
        [
          ATTESTATION_TYPEHASH,
          MESSAGE.eventId,
          MESSAGE.agreementId,
          MESSAGE.milestoneId,
          MESSAGE.action,
          MESSAGE.evidenceHash,
          MESSAGE.policyHash,
          MESSAGE.policyVersion,
          MESSAGE.actionSequence,
          MESSAGE.deadline,
        ],
      ),
    );
    const manual = keccak256(`0x1901${ONCHAIN_DOMAIN_SEPARATOR.slice(2)}${structHash.slice(2)}` as Hex);
    expect(viaViem).toBe(manual);
    expect(viaViem).toBe("0xe7ff08e40d2df3e084beb76b647af3149418e282afe104f8f98bce05d1522b72");
  });
});
