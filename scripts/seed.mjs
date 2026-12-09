// Creates the demo key set, funds the actors on Arc, and prints what the demo run consumes.
import { createPublicClient, createWalletClient, http, parseEther, formatEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { ARC } from "../src/config.mjs";

mkdirSync("data", { recursive: true });
const chain = { id: ARC.chainId, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: { default: { http: [ARC.rpc] } } };
const pub = createPublicClient({ chain, transport: http(ARC.rpc) });
const deployerKey = readFileSync(process.env.DEPLOYER_KEY_FILE ?? "../arc-walrus-spike/.key", "utf8").trim();
const funder = createWalletClient({ account: privateKeyToAccount(deployerKey), chain, transport: http(ARC.rpc) });

const keysPath = "data/keys.json";
const keys = existsSync(keysPath)
  ? JSON.parse(readFileSync(keysPath, "utf8"))
  : {
      client: deployerKey,
      contractor: generatePrivateKey(),
      verifier: generatePrivateKey(),
      suiKeyFile: "../seal-spike/.sui-key",
    };
writeFileSync(keysPath, JSON.stringify(keys, null, 2));

const addrs = {
  client: privateKeyToAccount(keys.client).address,
  contractor: privateKeyToAccount(keys.contractor).address,
  verifier: privateKeyToAccount(keys.verifier).address,
};

const out = { addresses: addrs, funding: [] };
for (const role of ["contractor", "verifier"]) {
  const addr = addrs[role];
  const bal = await pub.getBalance({ address: addr });
  if (bal < parseEther("0.5")) {
    const hash = await funder.sendTransaction({ to: addr, value: parseEther("1"), gas: 30_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 0n });
    await pub.waitForTransactionReceipt({ hash });
    out.funding.push({ role, address: addr, sent: "1 USDC", txHash: hash });
  } else {
    out.funding.push({ role, address: addr, sent: "already funded", balance: formatEther(bal) });
  }
}
out.deployerBalance = formatEther(await pub.getBalance({ address: addrs.client }));
console.log(JSON.stringify(out, null, 2));
