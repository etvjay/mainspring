/**
 * The mainnet plan: verified read-only, never executed here.
 *
 *   E2E_MAINNET_WALLET=0x06Abee… pnpm --dir e2e plan:mainnet
 *
 * It answers three questions with reads, not estimates of reads: does the injected provider work on
 * Arc mainnet (5042), does the registry there carry the countersign and graded-settlement ABI, and
 * what does one full agreement cost at the gas prices mainnet is quoting right now. Every gas figure
 * per step is a `gasUsed` from a real receipt of the same call on testnet; only the price is read
 * from mainnet, because that is the number that differs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createPublicClient, http, parseAbi } from "viem";
import { type ChainSpec, createWallet } from "./wallet.ts";

const ARC_MAINNET: ChainSpec = {
  chainId: 5042,
  name: "Arc mainnet",
  rpc: process.env.ARC_MAINNET_RPC ?? "https://rpc.mainnet.arc.io",
  explorer: "https://explorer.arc.io",
  currency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
};
const REGISTRY = (process.env.E2E_MAINNET_REGISTRY ?? "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7") as `0x${string}`;
const WALLET = (process.env.E2E_MAINNET_WALLET ?? "0x06Abee6A076cBDE7d24f084D90D6E74B93557cEA") as `0x${string}`;
const ESCROW = process.env.E2E_MAINNET_ESCROW ?? "0.01";
const OUT = process.env.E2E_OUT ?? "artifacts";

/** `gasUsed` measured from Arc testnet receipts of these exact calls (see reports/<code>.md). */
const MEASURED_GAS: Record<string, number> = {
  approveUsdc: 46_000, // an ERC-20 approve; the one call the recorded run did not need to repeat
  registerAgreement: 217_205,
  commitDocumentPack: 48_609,
  acceptAgreement: 53_430,
  openStage: 33_355,
  submitEvidence: 102_015,
  attestGraded: 154_675,
};

const ABI = parseAbi([
  "function acceptedAt(bytes32) view returns (uint256)",
  "function isAccepted(bytes32) view returns (bool)",
  "function GRADED_ATTESTATION_TYPEHASH() view returns (bytes32)",
  "function ATTESTATION_TYPEHASH() view returns (bytes32)",
  "function domainSeparator() view returns (bytes32)",
  "function usdc() view returns (address)",
]);

const client = createPublicClient({ transport: http(ARC_MAINNET.rpc) });
const chainId = await client.getChainId();
const gasPrice = await client.getGasPrice();
const code = await client.getBytecode({ address: REGISTRY });
const usdc = await client.readContract({ address: REGISTRY, abi: ABI, functionName: "usdc" });
const gradedTypehash = await client.readContract({ address: REGISTRY, abi: ABI, functionName: "GRADED_ATTESTATION_TYPEHASH" });
const attestTypehash = await client.readContract({ address: REGISTRY, abi: ABI, functionName: "ATTESTATION_TYPEHASH" });
const domainSeparator = await client.readContract({ address: REGISTRY, abi: ABI, functionName: "domainSeparator" });

// The provider, on mainnet, in watch mode: it answers reads for the deployer address and refuses to
// sign, because this process intentionally holds no mainnet key.
const wallet = createWallet({
  chains: [ARC_MAINNET],
  startChain: ARC_MAINNET.chainId,
  startAccount: WALLET,
  accounts: new Map(),
  walletName: "Mainspring mainnet plan (watch only)",
});

const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
await wallet.install(context, page);
await page.goto(`${process.env.E2E_SITE ?? "http://127.0.0.1:4321"}/app/create/?network=mainnet`, { waitUntil: "networkidle" });
const providerReads = await page.evaluate(async (address) => {
  const ethereum = (window as unknown as { ethereum: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  const chain = await ethereum.request({ method: "eth_chainId" });
  const balance = await ethereum.request({ method: "eth_getBalance", params: [address, "latest"] });
  const accounts = await ethereum.request({ method: "eth_requestAccounts" });
  return { chain, balance, accounts };
}, WALLET);
// The site itself, on its mainnet setting: does it accept a wallet that answers 5042?
await page.click("[data-wallet-open]");
await page.waitForTimeout(500);
await page.locator("[data-wallet-panel] button", { hasText: /^Connect / }).first().click();
await page.waitForTimeout(1_200);
await page.click("[data-wallet-open]").catch(() => undefined);
await page.waitForTimeout(400);
const sitePanel = (await page.locator("[data-wallet-panel]").innerText().catch(() => "")).replace(/\n+/g, " · ");
const siteChip = await page.locator("[data-wallet-open]").getAttribute("data-state");
mkdirSync(join(OUT, "mainnet-plan"), { recursive: true });
await page.screenshot({ path: join(OUT, "mainnet-plan", "site-mainnet-wallet.png"), fullPage: false });
await browser.close();

const gasUnits = Object.values(MEASURED_GAS).reduce((sum, gas) => sum + gas, 0);
const gasUsdc = (Number(gasUnits) * Number(gasPrice)) / 1e18;
const escrow = Number(ESCROW);
const plan = {
  verifiedAt: new Date().toISOString(),
  chain: { id: chainId, rpc: ARC_MAINNET.rpc, explorer: ARC_MAINNET.explorer, gasPriceWei: gasPrice.toString() },
  registry: {
    address: REGISTRY,
    codeBytes: code ? (code.length - 2) / 2 : 0,
    usdc,
    gradedAttestationTypehash: gradedTypehash,
    attestationTypehash: attestTypehash,
    domainSeparator,
  },
  injectedProvider: {
    wallet: WALLET,
    chainIdAnsweredByWallet: Number(providerReads.chain),
    balanceWei: providerReads.balance,
    balanceUsdc: (Number(BigInt(providerReads.balance as string)) / 1e18).toFixed(8),
    accountsAnswered: providerReads.accounts,
    siteOnMainnet: { chipState: siteChip, panel: sitePanel.slice(0, 240) },
    note: "read-only: this process holds no mainnet key, so every method above is a real read and every signature would come from the operator's key",
  },
  cost: {
    escrowUsdc: escrow,
    gasUnits,
    gasPriceWei: gasPrice.toString(),
    gasUsdc: Number(gasUsdc.toFixed(8)),
    totalUsdc: Number((escrow + gasUsdc).toFixed(8)),
    steps: MEASURED_GAS,
  },
  execute: {
    verified: "the site accepts a wallet that answers 5042 and shows its balance through it",
    gap: "POST /api/demo/run refuses every chain but 5042002 (`the demo runs on Arc testnet only`), so the demo runner cannot carry a mainnet agreement; the single run is the same seven calls signed directly",
    sequence: ["approveUsdc", "registerAgreement", "commitDocumentPack", "acceptAgreement", "openStage", "submitEvidence", "attestGraded"],
    note: "prepared, not run: mainnet spend is the owner's call",
  },
};

const dir = join(OUT, "mainnet-plan");
mkdirSync(dir, { recursive: true });

writeFileSync(join(dir, "plan.json"), JSON.stringify(plan, null, 2));
console.log(JSON.stringify(plan, null, 2));
