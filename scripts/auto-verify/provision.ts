/**
 * One-time provisioning for an automated-verifier agreement: fresh keys, a Seal policy object, the
 * registration transaction, and the public descriptor the workflow reads.
 *
 *   node --experimental-transform-types scripts/auto-verify/provision.ts \
 *     --keys-out ~/.mainspring/auto-verify-keys.json \
 *     --out scripts/auto-verify/agreements/arc-testnet.json \
 *     --amount 0.05 --stages 2 --rule '{"all":[{"field":"metrics.testsPassing","op":">=","value":1}]}'
 *
 * The keys file is written outside the repository and never committed. The descriptor contains only
 * public data (addresses, ids, hashes).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { keccak256, parseUnits, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../../backend/src/chain/arc.ts";
import { config as runtime } from "../../backend/src/config.ts";
import { policyDocumentHash } from "../../backend/src/policy/document.ts";
import { createSealPolicy } from "../../backend/src/seal/policy.ts";
import { SealRegistry } from "../../backend/src/seal/principal.ts";
import type { AutoVerifyConfig } from "./config.ts";
import { policyDocument } from "./config.ts";
import { suiKeypairFromSecret } from "./keys.ts";

type Hex = `0x${string}`;

interface Args {
  keysOut: string;
  out: string;
  amount: string;
  stages: number;
  termEpochs: number;
  endDays: number;
  rule: string;
  registry: Hex;
  suiKey: string;
  title: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    keysOut: `${process.env.HOME}/.mainspring/auto-verify-keys.json`,
    out: resolve("scripts/auto-verify/agreements/arc-testnet.json"),
    amount: "0.05",
    stages: 2,
    termEpochs: 41,
    endDays: 10,
    rule: '{"all":[{"field":"metrics.testsPassing","op":">=","value":1}]}',
    registry: (process.env.REGISTRY_ADDRESS ?? "0xe061688ea455d9b13801f7b52b99407d9514ad62") as Hex,
    suiKey: process.env.MAINSPRING_SUI_WRITER_KEY ?? "",
    title: "mainspring automated verifier",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "--keys-out") args.keysOut = next();
    else if (arg === "--out") args.out = next();
    else if (arg === "--amount") args.amount = next();
    else if (arg === "--stages") args.stages = Number(next());
    else if (arg === "--term-epochs") args.termEpochs = Number(next());
    else if (arg === "--end-days") args.endDays = Number(next());
    else if (arg === "--rule") args.rule = next();
    else if (arg === "--registry") args.registry = next() as Hex;
    else if (arg === "--sui-key-file") args.suiKey = readFileSync(next(), "utf8").trim();
    else if (arg === "--title") args.title = next();
    else throw new Error(`unknown argument ${arg}`);
  }
  return args;
}

function loadKeys(path: string): { client: Hex; contractor: Hex; verifier: Hex } {
  if (existsSync(path))
    return JSON.parse(readFileSync(path, "utf8")) as { client: Hex; contractor: Hex; verifier: Hex };
  const keys = { client: generatePrivateKey(), contractor: generatePrivateKey(), verifier: generatePrivateKey() };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(keys, null, 2), { mode: 0o600 });
  return keys;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.suiKey) throw new Error("set MAINSPRING_SUI_WRITER_KEY or pass --sui-key-file (bech32 suiprivkey)");
  if (args.amount.split(".")[1]?.length && (args.amount.split(".")[1] as string).length > 6) {
    throw new Error("--amount takes USDC decimals (max 6)");
  }

  const keys = loadKeys(args.keysOut);
  const client = privateKeyToAccount(keys.client);
  const contractor = privateKeyToAccount(keys.contractor);
  const verifier = privateKeyToAccount(keys.verifier);
  const rule = JSON.parse(args.rule);
  const policyHash = policyDocumentHash({ version: 1, registry: args.registry, rule });

  const sui = suiKeypairFromSecret(args.suiKey);
  const seal = new SealRegistry();
  const agreementId = keccak256(toHex(`${args.title}:${Date.now()}`));
  const commitment = Buffer.from(keccak256(toHex(`${agreementId}:policy:v1`)).slice(2), "hex");
  const policyObjectId = await createSealPolicy(seal, sui, commitment, [contractor.address]);
  console.log(JSON.stringify({ event: "sealPolicy", policyObjectId, commitment: `0x${commitment.toString("hex")}` }));

  const perStage = parseUnits(args.amount, 6);
  const amounts = Array.from({ length: args.stages }, () => perStage);
  const agreementEnd = BigInt(Math.floor(Date.now() / 1000) + args.endDays * 86_400);
  const arc = new ArcClient(args.registry);

  const allowance = (await arc.pub.readContract({
    address: runtime.arc.usdc,
    abi: [
      {
        type: "function",
        name: "allowance",
        stateMutability: "view",
        inputs: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
        ],
        outputs: [{ type: "uint256" }],
      },
    ] as const,
    functionName: "allowance",
    args: [client.address, args.registry],
  })) as bigint;
  const total = amounts.reduce((sum, value) => sum + value, 0n);
  if (allowance < total) {
    const approved = await arc.send(keys.client, {
      address: runtime.arc.usdc,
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
      args: [args.registry, total],
    });
    console.log(JSON.stringify({ event: "approve", tx: approved.hash, gasUsed: approved.gasUsed }));
  }

  const registered = await arc.registerAgreement(keys.client, {
    agreementId,
    payee: contractor.address,
    verifier: verifier.address,
    policy: {
      policyHash,
      policyVersion: 1,
      termEpochs: args.termEpochs,
      agreementEnd,
      flags: 1,
      amounts,
    },
  });
  console.log(JSON.stringify({ event: "register", tx: registered.hash, gasUsed: registered.gasUsed }));

  // A descriptor names the Seal package its evidence is encrypted under, so provisioning needs one.
  const sealPackageId = runtime.sui.packageId;
  if (!sealPackageId) {
    throw new Error(`Seal is not available on ${runtime.sui.network}: ${runtime.sui.unavailableReason}`);
  }
  const descriptor: AutoVerifyConfig = {
    name: args.title,
    network: { chainId: runtime.arc.chainId, registry: args.registry },
    agreement: {
      id: agreementId,
      stage: 0,
      verifier: verifier.address,
      contractor: contractor.address,
    },
    policy: { version: 1, hash: policyHash, rule },
    seal: { packageId: sealPackageId, policyObjectId, commitment: `0x${commitment.toString("hex")}` },
    retention: { termEpochs: args.termEpochs, agreementEnd: Number(agreementEnd) },
    evidence: { paths: ["backend/src", "packages/shared/src", "contracts/src", "scripts/auto-verify"] },
  };
  const derived = policyDocumentHash(policyDocument(descriptor));
  if (derived.toLowerCase() !== policyHash.toLowerCase()) throw new Error("policy document hash drifted");

  const out = isAbsolute(args.out) ? args.out : resolve(args.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(descriptor, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        event: "provisioned",
        agreementId,
        client: client.address,
        contractor: contractor.address,
        verifier: verifier.address,
        policyHash,
        config: out,
        keys: args.keysOut,
      },
      null,
      2,
    ),
  );
}

await main();
