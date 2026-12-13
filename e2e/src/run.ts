/**
 * The browser run: a real wallet, a real chain, the shipped site.
 *
 *   PAYER_KEY=0x… PAYEE_KEY=0x… pnpm --dir e2e e2e
 *
 * Every write in this flow is a transaction the injected wallet signs with a real key and the Arc
 * RPC accepts. Nothing is stubbed: the site is the built `web/dist`, the API is the live service,
 * and the wallet answers EIP-1193 the way a browser extension does. The run records what it did as
 * JSON (every wallet request, every transaction hash, the run the service returned) and as
 * screenshots at each step, at each viewport it was asked for.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Page, chromium } from "playwright";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { serveSite } from "./serve.ts";
import { type ChainSpec, type WalletBridge, createWallet } from "./wallet.ts";

const TESTNET: ChainSpec = {
  chainId: 5042002,
  name: "Arc testnet",
  rpc: process.env.ARC_TESTNET_RPC ?? "https://rpc.testnet.arc.io",
  explorer: "https://explorer.testnet.arc.io",
  currency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
};
const MAINNET: ChainSpec = {
  chainId: 5042,
  name: "Arc mainnet",
  rpc: process.env.ARC_MAINNET_RPC ?? "https://rpc.mainnet.arc.io",
  explorer: "https://explorer.arc.io",
  currency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
};

const API_BASE = (process.env.E2E_API_BASE ?? "https://mainspring.64-177-224-185.sslip.io").replace(/\/+$/, "");
const VIEWPORTS = (process.env.E2E_VIEWPORTS ?? "1440x960,390x844").split(",").map((entry) => {
  const [width, height] = entry.trim().split("x").map(Number);
  return { width: width ?? 1440, height: height ?? 960, label: `${width}x${height}` };
});
const ESCROW = process.env.E2E_ESCROW ?? "0.01";
const OUT = process.env.E2E_OUT ?? `artifacts/${new Date().toISOString().replace(/[:.]/g, "-")}`;
const SITE_ROOT = process.env.E2E_SITE_DIST ?? new URL("../../web/dist", import.meta.url).pathname;
const PORT = Number(process.env.E2E_PORT ?? 4399);

const CLAUSE =
  "The contractor delivers a signed prototype and a passing build log by the deadline; the payer releases the escrowed amount when the evidence shows both artifacts.";
const RULE = "A link to the prototype build and the build log for the same commit.";
const EVIDENCE =
  "Prototype: https://example.test/proto/9f3c — build log: https://example.test/logs/9f3c passing, 0 failures, commit 9f3c.";

interface StepRecord {
  step: string;
  at: string;
  screenshot?: string;
  note?: string;
}

interface ViewportRun {
  viewport: string;
  agreementId?: string;
  runId?: string;
  steps: StepRecord[];
  walletCalls: WalletBridge["calls"];
  transactions: WalletBridge["sent"];
  acceptance?: Record<string, unknown>;
  settlement?: Record<string, unknown>;
  error?: string;
}

function loadKey(name: "PAYER_KEY" | "PAYEE_KEY"): Hex {
  const value = process.env[name];
  if (value && /^0x[0-9a-fA-F]{64}$/.test(value)) return value as Hex;
  const file = process.env[name === "PAYER_KEY" ? "E2E_PAYER_KEY_FILE" : "E2E_PAYEE_KEY_FILE"];
  if (file) {
    const raw = readFileSync(file, "utf8").trim();
    if (/^0x[0-9a-fA-F]{64}$/.test(raw)) return raw as Hex;
  }
  throw new Error(`${name} is not set (or its key file). Keys never live in the repository.`);
}

const api = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
};

async function step(run: ViewportRun, page: Page, dir: string, index: number, name: string, note?: string): Promise<void> {
  const file = join(dir, `${String(index).padStart(2, "0")}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  run.steps.push({ step: name, at: new Date().toISOString(), screenshot: file, ...(note ? { note } : {}) });
  console.log(`  [${run.viewport}] ${name}${note ? ` — ${note}` : ""}`);
}

async function walkWizard(page: Page, payeeAddress: Address): Promise<void> {
  await page.fill("input[aria-label='Agreement title']", "Prototype delivery, stage one");
  await page.fill("textarea[aria-label='The agreement, in plain language']", CLAUSE);
  await page.click("[data-wizard] .wiz-foot button:has-text('Next')");

  // The payer is filled from the connected wallet; the counterparty is the other key.
  await page.fill("input[aria-label='Counterparty address']", payeeAddress);
  if (!(await page.inputValue("input[aria-label='Payer address']"))) {
    throw new Error("the wizard did not default the payer to the connected wallet");
  }
  await page.click("[data-wizard] .wiz-foot button:has-text('Next')");

  await page.fill("textarea[aria-label='The evidence']", EVIDENCE);
  const rule = page.locator("input[aria-label='Evidence rule 1']");
  if ((await rule.inputValue()).includes("What the payee must hand over")) await rule.fill(RULE);
  await page.click("[data-wizard] .wiz-foot button:has-text('Next')");

  await page.fill("input[aria-label='Escrow amount in USDC']", ESCROW);
  await page.click("[data-wizard] .wiz-foot button:has-text('Next')");
}

async function runViewport(
  browser: Browser,
  spec: { width: number; height: number; label: string },
  keys: { payer: Hex; payee: Hex },
): Promise<ViewportRun> {
  const dir = join(OUT, spec.label);
  mkdirSync(dir, { recursive: true });
  const payerAddress = privateKeyToAccount(keys.payer).address;
  const payeeAddress = privateKeyToAccount(keys.payee).address;
  const run: ViewportRun = { viewport: spec.label, steps: [], walletCalls: [], transactions: [] };

  const wallet = createWallet({
    // The wallet starts on mainnet on purpose: the site must report the wrong chain and offer a
    // switch, and the switch must be the wallet's own method, not the site rewriting its state.
    startChain: MAINNET.chainId,
    startAccount: payerAddress,
    chains: [MAINNET, TESTNET],
    accounts: new Map([
      [payerAddress, { key: keys.payer, role: "payer" }],
      [payeeAddress, { key: keys.payee, role: "payee" }],
    ]),
  });

  let context: BrowserContext | null = null;
  try {
    context = await browser.newContext({ viewport: { width: spec.width, height: spec.height } });
    const page = await context.newPage();
    await wallet.install(context, page);
    await page.goto(`${SITE}${BASE}app/create/`, { waitUntil: "networkidle" });

    // 1. Connect. The wallet is on 5042, so the site must say so rather than pretend.
    await page.click("[data-wallet-open]");
    await page.waitForSelector("[data-wallet-panel]:not([hidden])");
    await step(run, page, dir, 1, "wallet-found", await page.locator("[data-wallet-panel]").innerText());
    await page.locator("[data-wallet-panel] button", { hasText: /^Connect / }).first().click();
    await page.waitForFunction(() => /^0x[0-9a-fA-F]{4}/.test(document.querySelector("[data-wallet-label]")?.textContent ?? ""), undefined, {
      timeout: 15_000,
    });
    await page.click("[data-wallet-open]");
    await page.waitForTimeout(300);
    const connectedPanel = await page.locator("[data-wallet-panel]").innerText();
    if (!/another chain/i.test(connectedPanel)) {
      throw new Error(`the site did not report the wrong chain; panel said: ${connectedPanel.slice(0, 200)}`);
    }
    await step(run, page, dir, 2, "connected-wrong-chain", connectedPanel.replace(/\n+/g, " · ").slice(0, 300));

    // 2. Switch. Only the wallet can move its own chain.
    await page.click("[data-wallet-switch]");
    await page.waitForFunction(() => document.querySelector("[data-wallet-open]")?.getAttribute("data-state") === "connected", undefined, {
      timeout: 15_000,
    });
    await step(run, page, dir, 3, "switched-to-arc", await page.locator("[data-wallet-panel]").innerText());
    await page.click("[data-wallet-open]");

    const resume = process.env.E2E_SIGN_AGREEMENT?.trim().toLowerCase();
    if (resume) {
      // An agreement already registered and waiting on its counterparty: the share-link half of the
      // flow, on its own, against the same site and the same service.
      run.agreementId = resume;
      const existing = await api<Record<string, unknown>>(`/api/demo/agreements/${resume}`);
      run.runId = String(existing.runId ?? "");
      run.settlement = { registered: summarize(existing) };
      await page.goto(`${SITE}${BASE}app/a/${resume}`, { waitUntil: "networkidle" });
      await step(run, page, dir, 4, "resumed-registered-agreement");
    } else {
      // 3. Write, name the parties, state the proof, set the escrow.
      await walkWizard(page, payeeAddress);
      await step(run, page, dir, 4, "review-before-register");
      const registerButton = page.locator("[data-wizard] .wiz-foot button.btn--solid");
      const registerLabel = (await registerButton.innerText()).replace(/\s+/g, " ").trim();
      await registerButton.click();
      await page.waitForURL(/\/app\/a\/0x[0-9a-f]{64}/i, { timeout: 180_000 });
      const registeredId = (page.url().match(/0x[0-9a-f]{64}/i) ?? [])[0];
      if (!registeredId) throw new Error(`no agreement id in ${page.url()}`);
      run.agreementId = registeredId;
      await page.waitForLoadState("networkidle");
      const record = await api<Record<string, unknown>>(`/api/demo/agreements/${registeredId}`);
      run.runId = String(record.runId ?? "");
      run.settlement = { registered: summarize(record) };
      await step(run, page, dir, 5, "registered-waiting", `button was "${registerLabel}"`);
    }
    const agreementId = run.agreementId as string;

    // 4. The payee. Same browser, other account: exactly what "switch wallet role" means.
    await wallet.become(payeeAddress);
    const signLink = `${SITE}${BASE}app/a/${agreementId}?sign=1`;
    await page.goto(signLink, { waitUntil: "networkidle" });
    const signBox = page.locator("[data-counterparty]");
    await signBox.waitFor({ timeout: 60_000 });
    const counterpartyState = await signBox.getAttribute("data-counterparty");
    if (counterpartyState !== "pending") throw new Error(`counterparty panel is "${counterpartyState}", not awaiting a signature`);
    await step(run, page, dir, 6, "payee-opens-share-link", "counterparty panel: awaiting signature");
    await page.locator("[data-sign-wallet]").click();
    // The wallet's transaction is the signature; the page then asks the service to record it. Both
    // outcomes are recorded here: a recording the service refuses is a finding, not a failure of the
    // browser flow, and the transaction hash itself is the proof that the payee signed on chain.
    await page.waitForFunction(
      () => {
        const text = document.querySelector("[data-sign-status]")?.textContent ?? "";
        const settled = text.startsWith("Recorded") || text.startsWith("only the payee") || /refused|reverted|answered|error/i.test(text);
        return settled || (text.length > 5 && !text.startsWith("Waiting for your wallet"));
      },
      undefined,
      { timeout: 240_000 },
    );
    const signed = wallet.sent.find((tx) => tx.selector === "0x8dbe1a11");
    // The page asks the service to record the signature after the transaction is mined. Give that
    // round trip its own window so the recorded status is the outcome, not "recording…".
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const text = (await page.locator("[data-sign-status]").innerText().catch(() => "")).trim();
      if (/^Recorded|^only the payee|refused|reverted|error/i.test(text)) break;
      await page.waitForTimeout(1_000);
    }
    const signStatus = (await page.locator("[data-sign-status]").innerText().catch(() => "")).trim();
    await step(run, page, dir, 7, "countersigned", `${signed?.hash ?? "no transaction"} · ${signStatus.slice(0, 120)}`);
    if (!signed) throw new Error(`the wallet sent no countersignature; page said: ${signStatus}`);

    const accepted = await api<Record<string, unknown>>(`/api/demo/agreements/${agreementId}`);
    run.acceptance = {
      ...((accepted.acceptance ?? {}) as Record<string, unknown>),
      pageStatus: signStatus,
      walletTx: signed.hash,
    };

    // 5. What the service did after the signature: the juror, the attestation, the settlement.
    let latest = accepted;
    const deadline = Date.now() + Number(process.env.E2E_SETTLE_TIMEOUT_MS ?? 240_000);
    while (Date.now() < deadline) {
      const settled = Boolean((latest as { settled?: boolean }).settled);
      const waiting = Boolean((latest as { awaitingPayeeAction?: boolean }).awaitingPayeeAction);
      if (settled || waiting) break;
      await page.waitForTimeout(5_000);
      latest = await api<Record<string, unknown>>(`/api/demo/agreements/${agreementId}`);
    }
    run.settlement = summarize(latest);
    await page.reload({ waitUntil: "networkidle" });
    await step(
      run,
      page,
      dir,
      8,
      (latest as { settled?: boolean }).settled ? "settled" : "after-countersign",
      (latest as { awaitingPayeeAction?: boolean }).awaitingPayeeAction ? "service stopped: awaiting a payee action" : "",
    );
  } catch (error) {
    run.error = error instanceof Error ? error.message : String(error);
    console.error(`  [${spec.label}] FAILED: ${run.error}`);
  } finally {
    run.walletCalls = wallet.calls;
    run.transactions = wallet.sent;
    await context?.close();
  }
  return run;
}

function summarize(run: Record<string, unknown>): Record<string, unknown> {
  const steps = (run.steps ?? []) as Array<Record<string, unknown>>;
  return {
    runId: run.runId,
    agreementId: run.agreementId,
    registry: run.registry,
    chainId: run.chainId,
    escrowUsdc: run.escrowUsdc,
    settled: run.settled,
    awaitingAcceptance: run.awaitingAcceptance,
    awaitingPayeeAction: run.awaitingPayeeAction,
    acceptance: run.acceptance,
    releaseBps: run.releaseBps,
    split: run.split,
    verdict: run.verdict,
    steps: steps.map((entry) => ({
      step: entry.step,
      actor: entry.actor,
      status: entry.status,
      title: entry.title,
      txHash: (entry.data as Record<string, unknown> | undefined)?.registerTx ?? entry.txHash ?? null,
      detail: entry.detail,
    })),
  };
}

const SITE = `http://127.0.0.1:${PORT}`;
const BASE = process.env.E2E_SITE_BASE ?? "/";

const keys = { payer: loadKey("PAYER_KEY"), payee: loadKey("PAYEE_KEY") };
mkdirSync(OUT, { recursive: true });

const server = await serveSite(SITE_ROOT, PORT);
const browser = await chromium.launch();
const results: ViewportRun[] = [];
try {
  for (const viewport of VIEWPORTS) results.push(await runViewport(browser, viewport, keys));
} finally {
  await browser.close();
  server.close();
}

const report = {
  startedAt: new Date().toISOString(),
  site: `${SITE}${BASE}`,
  siteDist: SITE_ROOT,
  api: API_BASE,
  escrowUsdc: ESCROW,
  runs: results,
  walletMethodsUsed: [...new Set(results.flatMap((run) => run.walletCalls.map((call) => call.method)))].sort(),
};
writeFileSync(join(OUT, "run.json"), JSON.stringify(report, null, 2));
console.log(`\nwallet methods the site used: ${report.walletMethodsUsed.join(", ")}`);
for (const run of results) {
  console.log(
    `${run.viewport}: ${run.error ? `FAILED ${run.error}` : `agreement ${run.agreementId}, settled ${String(run.settlement?.settled)}, txs ${run.transactions.map((t) => t.hash).join(" ") || "none"}`}`,
  );
}
console.log(`artifacts: ${OUT}`);
if (results.some((run) => run.error)) process.exitCode = 1;
