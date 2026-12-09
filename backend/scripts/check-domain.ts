// Asserts the deployed registry's EIP-712 domain separator equals the locally derived one.
import { ARC_CHAIN, eip712Domain } from "@mainspring/shared";
import { http, createPublicClient, encodeAbiParameters, keccak256, parseAbiParameters, stringToHex } from "viem";

const registry = (process.env.REGISTRY_ADDRESS ?? process.argv[2]) as `0x${string}`;
if (!registry) throw new Error("usage: check-domain.ts <registry address>");

const pub = createPublicClient({
  chain: {
    id: ARC_CHAIN.id,
    name: ARC_CHAIN.name,
    nativeCurrency: ARC_CHAIN.nativeCurrency,
    rpcUrls: { default: { http: [ARC_CHAIN.rpc] } },
  },
  transport: http(ARC_CHAIN.rpc),
});

const onchain = (await pub.readContract({
  address: registry,
  abi: [
    {
      name: "domainSeparator",
      type: "function",
      stateMutability: "view",
      inputs: [],
      outputs: [{ type: "bytes32" }],
    },
  ],
  functionName: "domainSeparator",
})) as `0x${string}`;

const domain = eip712Domain(registry);
const local = keccak256(
  encodeAbiParameters(parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"), [
    keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")),
    keccak256(stringToHex(domain.name)),
    keccak256(stringToHex(domain.version)),
    BigInt(domain.chainId),
    registry,
  ]),
);

console.log(JSON.stringify({ registry, domain, onchain, local, match: onchain === local }, null, 2));
