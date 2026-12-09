/**
 * Seeds a fresh sandbox agreement for the product path: draft through the API (public token),
 * register and fund escrow from the payer's own key, open stage 0 from the payee's. Prints the
 * agreement id and the exact command that scores it.
 *
 *   pnpm seed:sandbox
 *   EVAL_SANDBOX_AGREEMENT=<id> pnpm eval
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, http, keccak256, toHex, createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadContext } from "./context.ts";
import { REGISTRY_ABI } from "./e2e.ts";

const ctx = loadContext(new URL("..", import.meta.url).pathname.replace(/\/$/, ""), { skipE2e: false, skipBrowser: true });
const d = ctx.deployment;
const actors = ctx.actors;
if (!actors) throw new Error("no actor keys; set EVAL_KEYS");

const payer = privateKeyToAccount(actors.payer.key);
const payee = privateKeyToAccount(actors.payee.key);
const verifier = privateKeyToAccount(actors.verifier.key);
const client = (account: typeof payer) => createWalletClient({ account, transport: http(d.rpc, { timeout: 60_000 }) });

const send = async (account: typeof payer, to: `0x${string}`, data: `0x${string}`) => {
  const hash = await client(account).sendTransaction({ chain: undefined, to, data, gas: 2_000_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
  const receipt = await ctx.arc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`tx ${hash} reverted`);
  return hash;
};

const token = d.tokens.public || d.tokens.party;
const res = await fetch(`${d.apiBase}/api/agreements/draft`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-api-token": token },
  body: JSON.stringify({
    title: `eval sandbox ${new Date().toISOString()}`,
    amounts: ["0.01"],
    contractor: payee.address,
    verifier: verifier.address,
    payer: payer.address,
    releaseOnApproval: true,
    termEpochs: 53,
    agreementEndDays: 10,
    rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }] },
  }),
  signal: AbortSignal.timeout(180_000),
});
const text = await res.text();
if (!res.ok) throw new Error(`draft ${res.status}: ${text.slice(0, 300)}`);
const body = JSON.parse(text) as { artifacts: Record<string, unknown> };
const a = body.artifacts;
const amounts = (a.amounts as string[]).map(BigInt);
const total = amounts.reduce((x, y) => x + y, 0n);

const erc20 = [
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;
const allowance = await ctx.arc.readContract({ address: d.usdc, abi: erc20, functionName: "allowance", args: [payer.address, d.registry] });
if (allowance < total) {
  await send(payer, d.usdc, encodeFunctionData({ abi: erc20, functionName: "approve", args: [d.registry, total] }));
}
const registerTx = await send(
  payer,
  d.registry,
  encodeFunctionData({
    abi: REGISTRY_ABI,
    functionName: "registerAgreement",
    args: [
      a.agreementId as `0x${string}`,
      payee.address,
      verifier.address,
      {
        policyHash: a.policyHash as `0x${string}`,
        policyVersion: Number(a.policyVersion),
        termEpochs: Number(a.termEpochs),
        agreementEnd: BigInt(String(a.agreementEnd)),
        flags: Number(a.flags),
        amounts,
      },
    ],
  }),
);
const openTx = await send(payee, d.registry, encodeFunctionData({ abi: REGISTRY_ABI, functionName: "openStage", args: [a.agreementId as `0x${string}`, 0] }));

const record = {
  agreementId: a.agreementId,
  registerTx,
  openTx,
  totalEscrow: total.toString(),
  tokenRole: token === d.tokens.public ? "public" : "party",
  scoreWith: `EVAL_SANDBOX_AGREEMENT=${a.agreementId} pnpm eval`,
};
try {
  mkdirSync(ctx.paths.runs, { recursive: true });
  writeFileSync(join(ctx.paths.runs, "sandbox.json"), JSON.stringify(record, null, 2));
} catch {
  /* the printed record is the contract; the file is a convenience for the runner */
}
console.log(
  JSON.stringify(
    {
      agreementId: a.agreementId,
      registerTx,
      openTx,
      totalEscrow: total.toString(),
      tokenRole: token === d.tokens.public ? "public" : "party",
      scoreWith: `EVAL_SANDBOX_AGREEMENT=${a.agreementId} pnpm eval`,
    },
    null,
    2,
  ),
);
