/**
 * Proof: registration succeeds with only the client's key present. The process holds no contractor
 * or verifier key, and the draft it registers came from a service that signs nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../src/chain/arc.ts";
import { config } from "../src/config.ts";
import { makeCall } from "./proof-shared.ts";

const key = (process.env.CLIENT_PRIVATE_KEY ?? "") as `0x${string}`;
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("set CLIENT_PRIVATE_KEY (and nothing else)");
const account = privateKeyToAccount(key);
const otherKeys = ["CONTRACTOR_PRIVATE_KEY", "VERIFIER_PRIVATE_KEY"].filter((name) => process.env[name]);
if (otherKeys.length) throw new Error(`this proof must hold only the client key, found: ${otherKeys.join(", ")}`);

const keysFile = `${config.dataDir}/keys.json`;
if (existsSync(keysFile) && !process.env.ALLOW_DEMO_KEY_FILE) {
  throw new Error("data/keys.json is on disk; this proof is only meaningful without it (or set ALLOW_DEMO_KEY_FILE)");
}

const registry = (() => {
  const file = `${config.dataDir}/deployment.json`;
  if (process.env.REGISTRY_ADDRESS) return process.env.REGISTRY_ADDRESS as `0x${string}`;
  if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { registry: `0x${string}` }).registry;
  throw new Error("no registry address");
})();

const call = makeCall(process.env.BASE ?? "http://127.0.0.1:4000");
const arc = new ArcClient(registry);

const draft = await call<{
  agreementId: `0x${string}`;
  expectedSigner: string;
  artifacts: {
    agreementId: `0x${string}`;
    policyHash: `0x${string}`;
    policyVersion: number;
    termEpochs: number;
    agreementEnd: number;
    flags: number;
    amounts: string[];
    payee: `0x${string}`;
    verifier: `0x${string}`;
  };
  typedData: { digest: `0x${string}` };
}>("POST", "/api/agreements/draft", {
  title: "Proof: client-only registration",
  amounts: ["0.1"],
  payer: account.address,
  contractor: process.env.PAYEE_ADDRESS,
  verifier: process.env.VERIFIER_ADDRESS,
});

if (draft.expectedSigner.toLowerCase() !== account.address.toLowerCase()) {
  throw new Error(`the service expects ${draft.expectedSigner} to sign, not ${account.address}`);
}

const { artifacts } = draft;
const total = artifacts.amounts.reduce((sum, a) => sum + BigInt(a), 0n);
const approve = await arc.send(key, {
  address: config.arc.usdc,
  abi: [
    {
      type: "function",
      name: "approve",
      stateMutability: "nonpayable",
      inputs: [
        { name: "spender", type: "address" },
        { name: "amount", type: "uint256" },
      ],
      outputs: [{ type: "bool" }],
    },
  ] as const,
  functionName: "approve",
  args: [registry, total],
});
const registered = await arc.registerAgreement(key, {
  agreementId: artifacts.agreementId,
  payee: artifacts.payee,
  verifier: artifacts.verifier,
  policy: {
    policyHash: artifacts.policyHash,
    policyVersion: artifacts.policyVersion,
    termEpochs: artifacts.termEpochs,
    agreementEnd: BigInt(artifacts.agreementEnd),
    flags: artifacts.flags,
    amounts: artifacts.amounts.map((a) => BigInt(a)),
  },
});

console.log(
  JSON.stringify(
    {
      proof: "client-only registration",
      keyHeld: process.env.CLIENT_PRIVATE_KEY ? "CLIENT_PRIVATE_KEY" : "none",
      otherKeysPresent: otherKeys,
      expectedSigner: draft.expectedSigner,
      typedDataDigest: draft.typedData.digest,
      approveTx: approve.hash,
      registerTx: registered.hash,
      gasUsed: registered.gasUsed,
      agreementId: artifacts.agreementId,
    },
    null,
    2,
  ),
);
