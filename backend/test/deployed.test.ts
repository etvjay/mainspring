/**
 * Drift guard between the source tree and the deployed contract (ADR 0007).
 *
 * The signature domain, the attestation typehash and the registry address are what a rebuild can
 * silently break, so they are read from Arc and compared to the constants compiled from source. If
 * this suite cannot reach the RPC it fails rather than skips: a silent skip is how drift ships.
 */
import {
  ARC_CHAIN,
  ATTESTATION_TYPEHASH,
  REGISTRY_ADDRESS as REGISTRY_ADDRESS_FROM_SHARED,
  eip712Domain,
} from "@mainspring/shared";
import {
  http,
  type Hex,
  createPublicClient,
  encodeAbiParameters,
  keccak256,
  parseAbiParameters,
  stringToHex,
} from "viem";
import { describe, expect, it } from "vitest";

const REGISTRY = (process.env.REGISTRY_ADDRESS ?? REGISTRY_ADDRESS_FROM_SHARED) as Hex;
const ONCHAIN_DOMAIN_SEPARATOR = "0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5";

const ABI = [
  {
    name: "ATTESTATION_TYPEHASH",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "bytes32" }],
  },
  { name: "domainSeparator", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
  { name: "MAX_TERM_EPOCHS", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
  { name: "MAX_STAGES", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
] as const;

const pub = createPublicClient({
  chain: {
    id: ARC_CHAIN.id,
    name: ARC_CHAIN.name,
    nativeCurrency: ARC_CHAIN.nativeCurrency,
    rpcUrls: { default: { http: [ARC_CHAIN.rpc] } },
  },
  transport: http(ARC_CHAIN.rpc),
});

const read = async (functionName: (typeof ABI)[number]["name"]) =>
  (await pub.readContract({ address: REGISTRY, abi: ABI, functionName })) as Hex | number;

describe("deployed contract matches this source tree", () => {
  it("reports the attestation typehash the source compiles to", async () => {
    expect(await read("ATTESTATION_TYPEHASH")).toBe(ATTESTATION_TYPEHASH);
  });

  it("reports the domain separator derived from the protocol domain", async () => {
    const domain = eip712Domain(REGISTRY);
    const derived = keccak256(
      encodeAbiParameters(parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"), [
        keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")),
        keccak256(stringToHex(domain.name)),
        keccak256(stringToHex(domain.version)),
        BigInt(domain.chainId),
        REGISTRY,
      ]),
    );
    expect(await read("domainSeparator")).toBe(derived);
    expect(derived).toBe(ONCHAIN_DOMAIN_SEPARATOR);
  });

  it("enforces the retention bounds the source declares", async () => {
    expect(Number(await read("MAX_TERM_EPOCHS"))).toBe(53);
    expect(Number(await read("MAX_STAGES"))).toBe(64);
  });
});
