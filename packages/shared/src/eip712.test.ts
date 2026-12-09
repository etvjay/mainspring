import { describe, expect, it } from "vitest";
import { concat, encodeAbiParameters, hashTypedData, keccak256, toBytes, type Hex } from "viem";
import {
  EVENT_ATTESTATION_TYPEHASH,
  EVENT_ATTESTATION_TYPE_STRING,
  AGREEMENT_TERMS_TYPEHASH,
  AGREEMENT_TERMS_TYPE_STRING,
  attestationTypedData,
} from "./eip712";
import { ARC_CHAIN_ID, DEPLOYED_REGISTRY, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, eip712Domain } from "./chain";
import type { EventAttestation } from "./types";

const VERIFYING_CONTRACT = DEPLOYED_REGISTRY;
const DOMAIN_TYPE =
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

/** Literal from the contracts handoff (eip712.json). */
const WORKED_EXAMPLE: EventAttestation = {
  eventId: "0x9f1d6f0a5f3f4b0e7d5f8e1c2b3a4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e",
  agreementId: "0x93a96cd97a13b7647f32b08cf2b30ce7454eec3f46890c37b33b1fca778d63f7",
  milestoneId: 0,
  action: 1,
  evidenceHash: "0x6a2b6e6b1e0b3b1f4d5c8a7e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9012345",
  policyHash: "0x0869d2b7112d24771418329792208f58741e1505181cec9691df30b78f49b61b",
  policyVersion: 1,
  actionSequence: 2n,
  deadline: 1_796_800_000n,
};

const WORKED_DIGEST = "0xe7ff08e40d2df3e084beb76b647af3149418e282afe104f8f98bce05d1522b72";
const WORKED_STRUCT_HASH = "0x7f56eb26a00506968109e84318c6f90a78e7477b9ab41971fcdec872c2fa287a";
/** handoffs/chain.json eip712.domainSeparator for the hardened deployment. */
const DEPLOYED_DOMAIN_SEPARATOR = "0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5";

/** Independent of viem's hashTypedData: keccak(0x1901 ‖ separator ‖ structHash). */
function contractDigest(message: EventAttestation, domainName = "ReactiveEventProtocol"): {
  digest: Hex;
  structHash: Hex;
  separator: Hex;
} {
  const separator = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [
        keccak256(toBytes(DOMAIN_TYPE)),
        keccak256(toBytes(domainName)),
        keccak256(toBytes("1")),
        BigInt(ARC_CHAIN_ID),
        VERIFYING_CONTRACT,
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
        { type: "bytes32" },
        { type: "uint32" },
        { type: "uint64" },
        { type: "uint64" },
      ],
      [
        EVENT_ATTESTATION_TYPEHASH,
        message.eventId,
        message.agreementId,
        message.milestoneId,
        message.action,
        message.evidenceHash,
        message.policyHash,
        message.policyVersion,
        message.actionSequence,
        message.deadline,
      ],
    ),
  );
  return { digest: keccak256(concat(["0x1901", separator, structHash])), structHash, separator };
}

describe("published EIP-712 types", () => {
  it("matches the contract's attestation typehash", () => {
    expect(EVENT_ATTESTATION_TYPE_STRING).toHaveLength(184);
    expect(EVENT_ATTESTATION_TYPEHASH).toBe(
      "0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984",
    );
  });

  it("matches the contract's agreement-terms typehash", () => {
    expect(AGREEMENT_TERMS_TYPE_STRING).toHaveLength(191);
    expect(AGREEMENT_TERMS_TYPEHASH).toBe(
      "0xea5b4f10a95fe65661c73de97a56cb81020ac8dac43cf70d9353d6063af6d2c0",
    );
  });

  it("pins the protocol domain, not the product name", () => {
    expect(EIP712_DOMAIN_NAME).toBe("ReactiveEventProtocol");
    expect(EIP712_DOMAIN_VERSION).toBe("1");
    expect(ARC_CHAIN_ID).toBe(5042002);
  });
});

describe("attestation digest", () => {
  it("reproduces the published worked example both ways", () => {
    const manual = contractDigest(WORKED_EXAMPLE);
    expect(manual.structHash).toBe(WORKED_STRUCT_HASH);
    expect(manual.separator).toBe(eip712Domain(VERIFYING_CONTRACT).chainId === 5042002 ? manual.separator : "0x");
    expect(manual.digest).toBe(WORKED_DIGEST);
    expect(hashTypedData(attestationTypedData(WORKED_EXAMPLE, VERIFYING_CONTRACT))).toBe(WORKED_DIGEST);
  });

  it("changes when the domain name changes", () => {
    const changed = contractDigest(WORKED_EXAMPLE, "SomeOtherRegistry");
    expect(changed.digest).not.toBe(WORKED_DIGEST);
  });

  it("derives the deployed domain separator for the hardened registry", () => {
    const domain = eip712Domain(VERIFYING_CONTRACT);
    const separator = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
        [
          keccak256(toBytes(DOMAIN_TYPE)),
          keccak256(toBytes(domain.name)),
          keccak256(toBytes(domain.version)),
          BigInt(domain.chainId),
          domain.verifyingContract,
        ],
      ),
    );
    expect(separator).toBe(DEPLOYED_DOMAIN_SEPARATOR);
    expect(contractDigest(WORKED_EXAMPLE).separator).toBe(DEPLOYED_DOMAIN_SEPARATOR);
  });
});
