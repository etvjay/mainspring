// Deploys ReactiveEventRegistry to Arc (testnet by default, mainnet on request) and writes
// data/deployment.<network>.json. A mainnet send needs a funded key, an explicit acknowledgement, and
// a chain id read back from the RPC before anything is signed.
//
//   pnpm deploy:arc                     # testnet, reads DEPLOYER_KEY_FILE (default ../.key)
//   pnpm deploy:arc -- --network mainnet --dry-run
//   I_UNDERSTAND_MAINNET_SPEND=1 pnpm deploy:arc -- --network mainnet
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { NETWORKS, type NetworkName, eip712Domain, parseNetwork } from "@mainspring/shared";
import { http, type Abi, createPublicClient, createWalletClient, encodeDeployData, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

function repoRoot(): string {
  let dir = process.cwd();
  for (;;) {
    try {
      readFileSync(`${dir}/pnpm-workspace.yaml`);
      return dir;
    } catch {
      const parent = dir.replace(/\/[^/]+$/, "") || "/";
      if (parent === dir) return process.cwd();
      dir = parent;
    }
  }
}

const root = repoRoot();
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
};
const has = (name: string): boolean => argv.includes(name);

const network: NetworkName = parseNetwork(flag("--network") ?? process.env.ARC_NETWORK ?? process.env.NETWORK);
const def = NETWORKS[network].arc;
const rpc = process.env.ARC_RPC ?? def.rpc;
const dryRun = has("--dry-run");
const keyFile = process.env.DEPLOYER_KEY_FILE ?? (network === "mainnet" ? "" : `${root}/.key`);

if (!keyFile) {
  console.error(
    JSON.stringify({
      error: `a ${network} deployment needs DEPLOYER_KEY_FILE pointing at a funded key`,
      network,
      rpc,
      funded: false,
    }),
  );
  process.exit(2);
}

let key: `0x${string}`;
try {
  key = readFileSync(keyFile, "utf8").trim() as `0x${string}`;
} catch (error) {
  console.error(JSON.stringify({ error: `cannot read DEPLOYER_KEY_FILE: ${String(error)}`, network }));
  process.exit(2);
}
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error(JSON.stringify({ error: "DEPLOYER_KEY_FILE is not a 32-byte hex private key", network }));
  process.exit(2);
}

const account = privateKeyToAccount(key);
const chain = {
  id: def.chainId,
  name: def.name,
  nativeCurrency: def.nativeCurrency,
  rpcUrls: { default: { http: [rpc] } },
};
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ account, chain, transport: http(rpc) });

const onchain = await pub.getChainId();
if (onchain !== def.chainId) {
  console.error(
    JSON.stringify({
      error: `${rpc} answers chain ${onchain}, but --network ${network} is chain ${def.chainId}`,
      network,
      rpc,
    }),
  );
  process.exit(1);
}

const artifactPath = `${root}/contracts/out/ReactiveEventRegistry.sol/ReactiveEventRegistry.json`;
const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as {
  abi: readonly unknown[];
  bytecode: { object: `0x${string}` };
};

const balance = await pub.getBalance({ address: account.address });
const data = encodeDeployData({
  abi: artifact.abi as Abi,
  bytecode: artifact.bytecode.object,
  args: [def.usdc],
});
const estimate = await pub.estimateGas({ account: account.address, data });
// Arc under-reports this deployment: the historical send uses estimate * 2 + 100k.
const gas = estimate * 2n + 100_000n;
const maxFeePerGas = 30_000_000_000n;
const worstCaseFee = gas * maxFeePerGas;

const plan = {
  network,
  chainId: def.chainId,
  rpc,
  deployer: account.address,
  balanceUSDC: formatEther(balance),
  gasEstimate: estimate.toString(),
  gasSent: gas.toString(),
  maxFeePerGasGwei: Number(maxFeePerGas) / 1e9,
  worstCaseFeeUSDC: formatEther(worstCaseFee),
  dryRun,
};

if (balance === 0n) {
  console.error(JSON.stringify({ ...plan, error: "deployer has no USDC on this network; nothing was sent" }));
  process.exit(2);
}
if (balance < worstCaseFee) {
  console.error(
    JSON.stringify({
      ...plan,
      error: `deployer holds ${formatEther(balance)} USDC, under the ${formatEther(worstCaseFee)} worst case; fund it or nothing is sent`,
    }),
  );
  process.exit(2);
}
if (network === "mainnet" && !dryRun && process.env.I_UNDERSTAND_MAINNET_SPEND !== "1") {
  console.error(
    JSON.stringify({
      ...plan,
      error: "mainnet spend is not acknowledged; re-run with I_UNDERSTAND_MAINNET_SPEND=1 once the key is funded",
    }),
  );
  process.exit(3);
}
if (dryRun) {
  console.log(JSON.stringify({ ...plan, sent: false }, null, 2));
  process.exit(0);
}

const hash = await wallet.sendTransaction({
  data,
  gas,
  maxFeePerGas,
  maxPriorityFeePerGas: 0n,
});
const receipt = await pub.waitForTransactionReceipt({ hash });
if (receipt.status !== "success") {
  console.error(JSON.stringify({ ...plan, txHash: hash, error: "the deployment transaction reverted" }));
  process.exit(1);
}

const deployment = {
  network,
  registry: receipt.contractAddress as `0x${string}`,
  txHash: hash,
  blockNumber: Number(receipt.blockNumber),
  gasUsed: Number(receipt.gasUsed),
  feeUSDC: formatEther(receipt.gasUsed * receipt.effectiveGasPrice),
  chainId: def.chainId,
  rpc,
  explorer: def.explorer,
  domain: eip712Domain(receipt.contractAddress as `0x${string}`, def.chainId),
};
const outDir = `${root}/data`;
mkdirSync(outDir, { recursive: true });
const outFile = `${outDir}/deployment.${network}.json`;
writeFileSync(outFile, JSON.stringify(deployment, null, 2));
console.log(
  JSON.stringify(
    {
      ...deployment,
      wrote: outFile,
      env: {
        NETWORK: network,
        ARC_NETWORK: network,
        ARC_RPC: rpc,
        ARC_EXPLORER: def.explorer,
        REGISTRY_ADDRESS: deployment.registry,
        DEMO_REGISTRY_ADDRESS: deployment.registry,
      },
    },
    null,
    2,
  ),
);
