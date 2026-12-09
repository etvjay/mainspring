import { createPublicClient, createWalletClient, http, formatEther, encodeDeployData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { ARC } from "../src/config.mjs";

const key = readFileSync(process.env.DEPLOYER_KEY_FILE ?? "../arc-walrus-spike/.key", "utf8").trim();
const account = privateKeyToAccount(key);
const chain = { id: ARC.chainId, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: { default: { http: [ARC.rpc] } } };
const wallet = createWalletClient({ account, chain, transport: http(ARC.rpc) });
const pub = createPublicClient({ chain, transport: http(ARC.rpc) });
const { abi, bytecode } = JSON.parse(readFileSync("build/MilestoneRegistry.json", "utf8"));

const balance = await pub.getBalance({ address: account.address });
console.log(JSON.stringify({ deployer: account.address, balanceUSDC: formatEther(balance) }));
if (balance === 0n) { console.error("no funds"); process.exit(2); }

const deployData = encodeDeployData({ abi, bytecode, args: [ARC.usdc] });
const gasEstimate = await pub.estimateGas({ account: account.address, data: deployData, value: 0n }).catch(() => 1_500_000n);
const gas = gasEstimate * 2n + 50_000n;
const hash = await wallet.deployContract({ abi, bytecode, args: [ARC.usdc], gas, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 0n });
console.log("deploy tx", hash);
const rc = await pub.waitForTransactionReceipt({ hash });
const fee = rc.gasUsed * rc.effectiveGasPrice;
const out = {
  registry: rc.contractAddress,
  txHash: hash,
  blockNumber: Number(rc.blockNumber),
  gasUsed: Number(rc.gasUsed),
  effectiveGasPriceGwei: Number(rc.effectiveGasPrice) / 1e9,
  feeUSDC: formatEther(fee),
  deployer: account.address,
  chainId: ARC.chainId,
  domain: { ...ARC.eip712, chainId: ARC.chainId, verifyingContract: rc.contractAddress },
};
mkdirSync("data", { recursive: true });
writeFileSync("data/deployment.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));

function encodeArgs() {
  // constructor(IERC20) — left empty here because estimateGas with constructor args is optional
  return "";
}
