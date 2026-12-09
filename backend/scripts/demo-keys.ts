// Creates three disposable Arc testnet keys for the console demo, funds the payer from the
// deployer, and writes data/keys.json (git-ignored) so the API runs on exactly these actors.
import { writeFileSync } from "node:fs";
import { ARC_CHAIN } from "@mainspring/shared";
import { http, createPublicClient, createWalletClient, formatEther, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { config, fromRoot } from "../src/config.ts";

const chain = {
  id: ARC_CHAIN.id,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};
const pub = createPublicClient({ chain, transport: http(config.arc.rpc) });

const deployerKey = process.env.DEPLOYER_PRIVATE_KEY ?? process.env.CLIENT_PRIVATE_KEY;
if (!deployerKey) throw new Error("set DEPLOYER_PRIVATE_KEY (the funded Arc testnet key) to fund the demo payer");
const deployer = privateKeyToAccount(deployerKey as `0x${string}`);
const funder = createWalletClient({ account: deployer, chain, transport: http(config.arc.rpc) });
void fromRoot;

const keys = {
  client: generatePrivateKey(),
  contractor: generatePrivateKey(),
  verifier: generatePrivateKey(),
};
const addresses = {
  client: privateKeyToAccount(keys.client).address,
  contractor: privateKeyToAccount(keys.contractor).address,
  verifier: privateKeyToAccount(keys.verifier).address,
};

const topUp = async (to: `0x${string}`, amount: string) => {
  const hash = await funder.sendTransaction({
    to,
    value: parseEther(amount),
    gas: 30_000n,
    maxFeePerGas: config.arc.maxFeePerGas,
    maxPriorityFeePerGas: 0n,
  });
  await pub.waitForTransactionReceipt({ hash });
  return hash;
};

const funding = {
  client: await topUp(addresses.client as `0x${string}`, "5"),
  contractor: await topUp(addresses.contractor as `0x${string}`, "0.5"),
  verifier: await topUp(addresses.verifier as `0x${string}`, "0.5"),
};

writeFileSync(`${config.dataDir}/keys.json`, JSON.stringify({ ...keys, suiKeyFile: "../.sui-key" }, null, 2));

console.log(
  JSON.stringify(
    {
      addresses,
      funding,
      balances: {
        client: formatEther(await pub.getBalance({ address: addresses.client })),
        contractor: formatEther(await pub.getBalance({ address: addresses.contractor })),
        verifier: formatEther(await pub.getBalance({ address: addresses.verifier })),
      },
      fundedFrom: deployer.address,
    },
    null,
    2,
  ),
);
