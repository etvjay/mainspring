// Creates the demo key set and funds the actors on Arc, then prints what the demo consumes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ARC_CHAIN } from "@mainspring/shared";
import { http, createPublicClient, createWalletClient, formatEther, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { config, fromRoot } from "../src/config.ts";

mkdirSync(config.dataDir, { recursive: true });
const chain = {
  id: ARC_CHAIN.id,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};
const pub = createPublicClient({ chain, transport: http(config.arc.rpc) });

const keysPath = `${config.dataDir}/keys.json`;
const suiKeyFile = process.env.SUI_KEY_FILE ?? "../.sui-key";

function readFunderKey(): `0x${string}` {
  if (process.env.CLIENT_PRIVATE_KEY) return process.env.CLIENT_PRIVATE_KEY as `0x${string}`;
  const file = fromRoot(process.env.DEPLOYER_KEY_FILE ?? "../.key");
  if (!existsSync(file)) {
    throw new Error(
      `actors need funding and no funder key was found: set DEPLOYER_KEY_FILE to a funded Arc key (missing ${file}), or CLIENT_PRIVATE_KEY`,
    );
  }
  return readFileSync(file, "utf8").trim() as `0x${string}`;
}

const keys = existsSync(keysPath)
  ? (JSON.parse(readFileSync(keysPath, "utf8")) as Record<string, string>)
  : { client: readFunderKey(), contractor: generatePrivateKey(), verifier: generatePrivateKey(), suiKeyFile };
writeFileSync(keysPath, JSON.stringify(keys, null, 2));

const addresses = {
  client: privateKeyToAccount(keys.client as `0x${string}`).address,
  contractor: privateKeyToAccount(keys.contractor as `0x${string}`).address,
  verifier: privateKeyToAccount(keys.verifier as `0x${string}`).address,
};

const funding: Array<Record<string, string>> = [];
const unfunded = [];
for (const role of ["contractor", "verifier"] as const) {
  const address = addresses[role];
  const balance = await pub.getBalance({ address });
  if (balance < parseEther("0.5")) unfunded.push({ role, address });
  else funding.push({ role, address, sent: "already funded", balance: formatEther(balance) });
}

if (unfunded.length > 0) {
  const funder = createWalletClient({
    account: privateKeyToAccount(readFunderKey()),
    chain,
    transport: http(config.arc.rpc),
  });
  for (const { role, address } of unfunded) {
    const hash = await funder.sendTransaction({
      to: address as `0x${string}`,
      value: parseEther("1"),
      gas: 30_000n,
      maxFeePerGas: config.arc.maxFeePerGas,
      maxPriorityFeePerGas: 0n,
    });
    await pub.waitForTransactionReceipt({ hash });
    funding.push({ role, address, sent: "1 USDC", txHash: hash });
  }
}

console.log(
  JSON.stringify(
    { addresses, funding, deployerBalance: formatEther(await pub.getBalance({ address: addresses.client })) },
    null,
    2,
  ),
);
