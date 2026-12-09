// Prints the EIP-712 preimages, their hashes and one worked attestation digest two ways:
// viem's hashTypedData, and the manual 0x1901 ‖ domainSeparator ‖ structHash construction.
import {
  AGREEMENT_TERMS_TYPEHASH,
  AGREEMENT_TERMS_TYPE_STRING,
  ATTESTATION_TYPEHASH,
  ATTESTATION_TYPES,
  ATTESTATION_TYPE_STRING,
  DOMAIN_TYPEHASH,
  DOMAIN_TYPE_STRING,
  REGISTRY_ADDRESS,
  eip712Domain,
} from "@mainspring/shared";
import { type Hex, encodeAbiParameters, hashTypedData, keccak256, parseAbiParameters, stringToHex } from "viem";

const registry = (process.env.REGISTRY_ADDRESS ?? REGISTRY_ADDRESS) as Hex;
const domain = eip712Domain(registry);

// Inputs from the settled invoice decision, so the shape is the one the verifier signs.
const message = {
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

const digestViaViem = hashTypedData({
  domain,
  types: ATTESTATION_TYPES,
  primaryType: "EventAttestation",
  message,
});

const structHash = keccak256(
  encodeAbiParameters(
    parseAbiParameters("bytes32, bytes32, bytes32, uint32, uint8, bytes32, bytes32, uint32, uint64, uint64"),
    [
      ATTESTATION_TYPEHASH,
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

const domainSeparator = keccak256(
  encodeAbiParameters(parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"), [
    DOMAIN_TYPEHASH,
    keccak256(stringToHex(domain.name)),
    keccak256(stringToHex(domain.version)),
    BigInt(domain.chainId),
    registry,
  ]),
);

const digestManual = keccak256(`0x1901${domainSeparator.slice(2)}${structHash.slice(2)}` as Hex);

console.log(
  JSON.stringify(
    {
      domain,
      typeStrings: {
        EventAttestation: { typeString: ATTESTATION_TYPE_STRING, typehash: ATTESTATION_TYPEHASH },
        AgreementTerms: { typeString: AGREEMENT_TERMS_TYPE_STRING, typehash: AGREEMENT_TERMS_TYPEHASH },
        EIP712Domain: { typeString: DOMAIN_TYPE_STRING, typehash: DOMAIN_TYPEHASH },
      },
      example: {
        message: {
          ...message,
          actionSequence: message.actionSequence.toString(),
          deadline: message.deadline.toString(),
        },
        structHash,
        domainSeparator,
        digestViaViem,
        digestManual,
        agree: digestViaViem === digestManual,
      },
    },
    null,
    2,
  ),
);
