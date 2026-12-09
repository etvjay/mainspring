// Deploys ReactiveEventRegistry to Arc and writes data/deployment.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ARC_CHAIN, eip712Domain } from "@mainspring/shared";
import { http, type Abi, createPublicClient, createWalletClient, encodeDeployData, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config, fromRoot } from "../src/config.ts";

const key = readFileSync(fromRoot(process.env.DEPLOYER_KEY_FILE ?? "../.key"), "utf8").trim() as `0x${string}`;
const account = privateKeyToAccount(key);
const chain = {
  id: ARC_CHAIN.id,
  name: ARC_CHAIN.name,
  nativeCurrency: ARC_CHAIN.nativeCurrency,
  rpcUrls: { default: { http: [config.arc.rpc] } },
};
const pub = createPublicClient({ chain, transport: http(config.arc.rpc) });
const wallet = createWalletClient({ account, chain, transport: http(config.arc.rpc) });

const artifactPath = fromRoot("contracts/out/ReactiveEventRegistry.sol/ReactiveEventRegistry.json");
const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as {
  abi: readonly unknown[];
  bytecode: { object: `0x${string}` };
};

const balance = await pub.getBalance({ address: account.address });
console.log(JSON.stringify({ deployer: account.address, balanceUSDC: formatEther(balance) }));
if (balance === 0n) throw new Error("deployer has no USDC");

const data = encodeDeployData({
  abi: artifact.abi as Abi,
  bytecode: artifact.bytecode.object,
  args: [config.arc.usdc],
});
const estimate = await pub.estimateGas({ account: account.address, data });
const hash = await wallet.sendTransaction({
  data,
  gas: estimate * 2n + 100_000n,
  maxFeePerGas: config.arc.maxFeePerGas,
  maxPriorityFeePerGas: 0n,
});
const receipt = await pub.waitForTransactionReceipt({ hash });
const deployment = {
  registry: receipt.contractAddress as `0x${string}`,
  txHash: hash,
  blockNumber: Number(receipt.blockNumber),
  gasUsed: Number(receipt.gasUsed),
  feeUSDC: formatEther(receipt.gasUsed * receipt.effectiveGasPrice),
  chainId: ARC_CHAIN.id,
  domain: eip712Domain(receipt.contractAddress as `0x${string}`),
};
mkdirSync(config.dataDir, { recursive: true });
writeFileSync(`${config.dataDir}/deployment.json`, JSON.stringify(deployment, null, 2));
console.log(JSON.stringify(deployment, null, 2));
