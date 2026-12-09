/**
 * E1 — one continuous browser session through the whole cycle at demo scale, signing with the
 * three demo keys through an injected EIP-1193 wallet (see wallet.ts). Every write is a real Arc
 * transaction from the persona's own key; every assertion is either the rendered UI or a chain read
 * of the same stage.
 *
 * Costs 0.2 USDC of testnet escrow plus gas. Refuses to start if the payer cannot cover it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { decodeEventLog, formatEther, parseAbiItem, type Hex } from "viem";
import type { Context } from "../context.ts";
import { REGISTRY_ABI } from "../e2e.ts";
import { poll, sleep } from "../util.ts";
import { servePublishedBundle, type Mirror } from "./mirror.ts";
import { createWallet, type WalletBridge } from "./wallet.ts";

export interface CycleStep {
  step: string;
  ok: boolean;
  detail: string;
  screenshot?: string;
  at: string;
}

export interface CycleResult {
  ok: boolean;
  agreementId: string;
  title: string;
  steps: CycleStep[];
  transactions: Record<string, string>;
  walletMethods: string[];
  chain: {
    payerBefore: string;
    payerAfter: string;
    payeeBefore: string;
    stageStates: number[];
    evidenceHash: string;
    evidenceExpiresAt: number;
    pendingAfter: string;
    payeeAfter: string;
    receipt: { eventId: string; tx: string; action: number } | null;
  };
  ui: { stageStates: string[]; receiptVisible: boolean; paymentTx: string };
  bundle: { path: string; localSha256: string; publishedSha256: string; identical: boolean; configKeys: string[] };
  error?: string;
}

const STATE: Record<number, string> = { 0: "NONE", 1: "LOCKED", 2: "OPEN", 3: "SUBMITTED", 4: "SETTLED", 5: "REJECTED" };
const EXECUTION_RECEIPT = parseAbiItem(
  "event ExecutionReceipt(bytes32 indexed agreementId, uint32 indexed stageId, bytes32 indexed eventId, uint8 action, bytes32 evidenceHash, uint64 actionSequence, uint64 timestamp)",
);

/** The console's exports are JSON-safe; everything this driver reads is text on screen. */
export async function runCycle(
  ctx: Context,
  artifactsDir: string,
  target?: { url: string; bundle: CycleResult["bundle"] },
  development?: { resumeFrom?: string },
): Promise<CycleResult> {
  const d = ctx.deployment;
  const actors = ctx.actors;
  if (!actors) throw new Error("no actor keys: set EVAL_KEYS to a demo-keys.json");
  mkdirSync(artifactsDir, { recursive: true });

  const result: CycleResult = {
    ok: false,
    agreementId: "",
    title: "",
    steps: [],
    transactions: {},
    walletMethods: [],
    chain: { payerBefore: "", payerAfter: "", payeeBefore: "", stageStates: [], evidenceHash: "", evidenceExpiresAt: 0, pendingAfter: "0", payeeAfter: "", receipt: null },
    ui: { stageStates: [], receiptVisible: false, paymentTx: "" },
    bundle: { path: "", localSha256: "", publishedSha256: "", identical: false, configKeys: [] },
  };

  const payerBalance = await ctx.arc.getBalance({ address: actors.payer.address });
  const payeeBalance = await ctx.arc.getBalance({ address: actors.payee.address });
  result.chain.payerBefore = formatEther(payerBalance);
  result.chain.payeeBefore = formatEther(payeeBalance);
  if (payerBalance < 300_000n) throw new Error(`payer ${actors.payer.address} holds ${formatEther(payerBalance)} USDC; needs at least 0.3 for a 0.2 escrow plus gas`);

  const mirror = target
    ? { url: target.url, bundle: target.bundle.path, bundleSha256: target.bundle.localSha256, publishedSha256: target.bundle.publishedSha256, configKeys: target.bundle.configKeys, close: async () => undefined }
    : await servePublishedBundle({
        site: d.site,
        apiBase: d.apiBase,
        tokens: {
          publicToken: d.tokens.public,
          demoToken: d.tokens.demo,
          demoAgreementId: d.tokens.demoAgreementId,
          partyToken: d.tokens.party,
          verifierToken: d.tokens.verifier,
        },
      });
  result.bundle = target?.bundle ?? {
    path: mirror.bundle,
    localSha256: mirror.bundleSha256,
    publishedSha256: mirror.publishedSha256,
    identical: mirror.bundleSha256 === mirror.publishedSha256,
    configKeys: mirror.configKeys,
  };

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const wallet = createWallet(d.rpc, d.chainId, actors as unknown as Parameters<typeof createWallet>[2]);
  await wallet.install(context, page);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 200)));

  const shot = async (name: string) => {
    const file = join(artifactsDir, `e1-${name}.png`);
    await page.screenshot({ path: file, fullPage: false }).catch(() => undefined);
    return file;
  };
  const record = (step: string, ok: boolean, detail: string, screenshot?: string) =>
    result.steps.push({ step, ok, detail, screenshot, at: new Date().toISOString() });
  const stage = async (id: Hex, index: number) =>
    (await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "stages", args: [id, index] })) as unknown as readonly [number, Hex, number, Hex, number, number, number, Hex, number, number, number];
  const stageState = async (id: Hex, index: number) => Number((await stage(id, index))[0]);

  const STAGE = 0;
  let agreementId: Hex = "0x";
  try {
    // ---- 1. Book: draft a two-stage agreement at 0.1 + 0.1 USDC.
    if (development?.resumeFrom) {
      agreementId = development.resumeFrom as Hex;
      result.agreementId = agreementId;
      result.title = "(resumed for harness development)";
      await page.goto(`${mirror.url}app`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(1500);
      await connectWallet(page);
      record("book: resumed", true, `development resume at ${development.resumeFrom}; steps 1-2 were proven by an earlier run`, await shot("0-resumed"));
    } else {
    await page.goto(`${mirror.url}app/agreements/new`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.locator("#title").waitFor({ timeout: 30_000 });
    const title = `eval browser cycle ${new Date().toISOString().slice(0, 19)}`;
    result.title = title;
    await page.locator("#title").fill(title);
    await page.locator("#description").fill("Two short stages booked by the eval harness, each 0.1 USDC, to show the browser can complete the whole cycle.");
    await page.locator("#contractor-name").fill("Eval Contractor");
    await page.locator("#contractor-address").fill(actors.payee.address);
    await page.locator("#verifier-name").fill("Eval Verifier");
    await page.locator("#verifier-address").fill(actors.verifier.address);
    await page.getByRole("button", { name: /add stage/i }).click();
    const stageTitles = page.locator('[id^="m-title-"]');
    const stageAmounts = page.locator('[id^="m-amount-"]');
    await stageTitles.nth(0).fill("Stage one — interface review");
    await stageTitles.nth(1).fill("Stage two — fix verification");
    await stageAmounts.nth(0).fill("0.1");
    await stageAmounts.nth(1).fill("0.1");
    record("book: fill the draft", true, `2 stages at 0.1 + 0.1 USDC; contractor ${actors.payee.address}; verifier ${actors.verifier.address}`, await shot("1-draft"));

    const draftResponse = page.waitForResponse((response) => response.url().includes("/api/agreements/draft") && response.request().method() === "POST", { timeout: 90_000 });
    await page.getByRole("button", { name: /create draft/i }).click();
    const response = await draftResponse;
    if (response.status() !== 200) throw new Error(`POST /api/agreements/draft -> HTTP ${response.status()}: ${(await response.text()).slice(0, 240)}`);
    await page.waitForURL(/\/app\/agreements\/0x[0-9a-fA-F]{64}/, { timeout: 30_000 });
    agreementId = /\/app\/agreements\/(0x[0-9a-fA-F]{64})/.exec(page.url())?.[1] as Hex;
    result.agreementId = agreementId;
    await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 20_000 });
    record("book: draft created", true, `HTTP 200; console moved to /app/agreements/${agreementId}`, await shot("2-agreement"));

    // ---- 2. Register and fund escrow from the client's own wallet.
    await connectWallet(page);
    const walletAddress = await page.locator("header").innerText();
    if (!walletAddress.toLowerCase().includes(actors.payer.address.slice(2, 6).toLowerCase())) {
      throw new Error(`the header does not show the connected payer ${actors.payer.address}`);
    }
    await page.getByRole("button", { name: /register & fund/i }).first().click();
    const registerDone = page.waitForResponse((r) => r.url().includes(`/api/agreements/${agreementId}/`) && r.request().method() === "POST", { timeout: 180_000 }).catch(() => null);
    await page.getByRole("button", { name: /^register [\d.,]+$/i }).click();
    const registered = await waitForChain(
      page,
      async () => {
        const read = (await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "agreements", args: [agreementId] })) as unknown as readonly unknown[];
        return read[10] === true;
      },
      180_000,
    );
    if (!registered.ok) {
      const shown = await page.locator("body").innerText().catch(() => "");
      const consoleError = registered.dialogError || /transaction failed[\s\S]{0,220}/i.exec(shown)?.[0]?.replace(/\s+/g, " ").trim() || "";
      throw new Error(
        `the registry never marked ${agreementId} active; wallet calls: ${wallet.methods.join(", ") || "none"}; transactions sent: ${JSON.stringify(wallet.sent.map((t) => t.selector))}` +
          (consoleError ? `; the console showed: ${consoleError}` : ""),
      );
    }
    const funded = await registerDone;
    const indexedAfterRegister = await poll(
      async () => {
        const body = (await fetch(`${d.apiBase}/api/agreements/${agreementId}`).then((r) => r.json()).catch(() => null)) as { milestones?: Array<{ state: string }> } | null;
        const first = body?.milestones?.[0]?.state;
        return first && first !== "NONE" ? first : undefined;
      },
      120_000,
      2000,
    );
    if (!indexedAfterRegister.value) throw new Error(`the service never indexed agreement ${agreementId} after registration, so its stage routes render "Stage not found"`);
    result.transactions.approve = wallet.sent.find((tx) => tx.to.toLowerCase() === d.usdc.toLowerCase())?.hash ?? "";
    result.transactions.register = wallet.sent.find((tx) => tx.to.toLowerCase() === d.registry.toLowerCase())?.hash ?? "";
    const agreement = (await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "agreements", args: [agreementId] })) as unknown as readonly unknown[];
    record(
      "approve and register",
      true,
      `agreements(${agreementId}) -> payer ${agreement[0]}, payee ${agreement[1]}, verifier ${agreement[2]}, stageCount ${agreement[5]}, active ${agreement[10]}; register tx ${result.transactions.register}`,
      await shot("3-registered"),
    );

    }
    // ---- 3. Contractor opens the stage.
    await dismiss(page);
    await persona(page, "Contractor", mirror.url);
    await wallet.switchTo("payee");
    await gotoWhenReady(page, mirror.url, `app/agreements/${agreementId}/stages/${STAGE}`);
    const alreadyOpen = (await stageState(agreementId, STAGE)) === 2;
    if (!alreadyOpen) await page.getByRole("button", { name: /^open stage$/i }).click({ timeout: 60_000 });
    const opened = await poll(async () => ((await stageState(agreementId, STAGE)) === 2 ? true : undefined), 120_000, 1500);
    if (!opened.value) throw new Error(`stage ${STAGE} stayed ${STATE[await stageState(agreementId, STAGE)]} after clicking Open stage`);
    if (!alreadyOpen) result.transactions.open = wallet.sent.at(-1)?.hash ?? "";
    record("stage: contractor opens", true, `stages(${agreementId.slice(0, 10)}…, ${STAGE}).state -> OPEN (2); tx ${result.transactions.open || "(already open)"}`, await shot("4-open"));
    await dismiss(page);

    // ---- 4. Seal and attach evidence.
    const evidenceFile = join(artifactsDir, "evidence.txt");
    writeFileSync(evidenceFile, `eval evidence for ${agreementId}\nall checks pass\n`);
    await page.locator('a[href*="/evidence"]').first().click({ timeout: 30_000 });
    await page.locator('input[type="file"]').setInputFiles(evidenceFile, { timeout: 30_000 });
    await page.getByRole("button", { name: /upload sealed evidence/i }).click({ timeout: 30_000 });
    const sealed = await page.getByText(/sealed, published and committed/i).first().waitFor({ timeout: 240_000 }).then(() => true).catch(() => false);
    if (!sealed) throw new Error(`the evidence route never reported a sealed submission: ${(await page.locator("body").innerText()).slice(0, 300)}`);
    const submitted = await poll(async () => ((await stageState(agreementId, STAGE)) === 3 ? true : undefined), 180_000, 1500);
    if (!submitted.value) throw new Error(`stage ${STAGE} is ${STATE[await stageState(agreementId, STAGE)]} on chain after the evidence upload`);
    const afterSubmit = await stage(agreementId, STAGE);
    result.transactions.submit = wallet.sent.at(-1)?.hash ?? "";
    result.chain.evidenceHash = String(afterSubmit[2]);
    result.chain.evidenceExpiresAt = Number(afterSubmit[3]);
    record(
      "evidence: seal, attach and commit",
      true,
      `stage SUBMITTED (3); evidenceHash ${result.chain.evidenceHash.slice(0, 18)}…; evidenceExpiresAt ${result.chain.evidenceExpiresAt}; submit tx ${result.transactions.submit}`,
      await shot("5-submitted"),
    );
    await dismiss(page);

    // The API index has to agree before the verifier route can evaluate the stage.
    const indexed = await poll(
      async () => {
        const detail = (await fetch(`${d.apiBase}/api/agreements/${agreementId}`).then((r) => r.json())) as { milestones?: Array<{ id: number; state: string }> };
        return detail.milestones?.find((m) => m.id === 0)?.state === "SUBMITTED" ? true : undefined;
      },
      120_000,
      2000,
    );
    record("index: the service sees the submission", Boolean(indexed.value), indexed.value ? `GET /api/agreements/${agreementId.slice(0, 10)}… reports stage 0 SUBMITTED after ${indexed.waitedMs} ms` : "the API never indexed the submission");

    // ---- 5. Verifier evaluates, signs the EIP-712 attestation and settles.
    await dismiss(page);
    await persona(page, "Verifier", mirror.url);
    await wallet.switchTo("verifier");
    await gotoWhenReady(page, mirror.url, `app/agreements/${agreementId}/stages/${STAGE}/verify`);
    const signButton = page.getByRole("button", { name: /run verifier & attest|sign attestation/i }).first();
    await signButton.waitFor({ timeout: 60_000 });
    await signButton.click();
    const settled = await poll(async () => ((await stageState(agreementId, STAGE)) === 4 ? true : undefined), 240_000, 2000);
    const stateNow = await stageState(agreementId, STAGE);
    if (!settled.value) throw new Error(`stage ${STAGE} is ${STATE[stateNow]} (${stateNow}) after the verifier attested: ${(await page.locator("body").innerText()).slice(0, 320)}`);
    const signedTyped = wallet.methods.includes("eth_signTypedData_v4");
    result.transactions.attest = wallet.sent.at(-1)?.hash ?? "";
    record(
      "verify: evaluate, sign, attest",
      signedTyped,
      `eth_signTypedData_v4 ${signedTyped ? "used" : "NOT used"}; stages(...).state -> SETTLED (4); attest tx ${result.transactions.attest}`,
      await shot("6-paid"),
    );
    await dismiss(page);

    // ---- 6. Withdraw the released funds.
    await dismiss(page);
    await dismiss(page);
    await persona(page, "Contractor", mirror.url);
    await wallet.switchTo("payee");
    await gotoWhenReady(page, mirror.url, `app/agreements/${agreementId}/stages/${STAGE}`);
    const pendingBefore = (await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "pendingWithdrawals", args: [actors.payee.address] })) as bigint;
    const withdraw = page.getByRole("button", { name: /^withdraw /i }).first();
    await withdraw.waitFor({ timeout: 60_000 });
    await withdraw.click();
    const withdrawn = await poll(
      async () => ((await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "pendingWithdrawals", args: [actors.payee.address] })) < pendingBefore ? true : undefined),
      180_000,
      1500,
    );
    result.chain.pendingAfter = String(await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "pendingWithdrawals", args: [actors.payee.address] }));
    result.transactions.withdraw = wallet.sent.at(-1)?.hash ?? "";
    if (!withdrawn.value) throw new Error(`pendingWithdrawals(payee) stayed ${pendingBefore} after clicking Withdraw`);
    record("withdraw: contractor claims", true, `pendingWithdrawals(payee) ${pendingBefore} -> ${result.chain.pendingAfter}; withdraw tx ${result.transactions.withdraw}`, await shot("7-withdrawn"));
    await dismiss(page);

    // ---- 7. The receipt: on chain in the attestation transaction, and on screen.
    const attestTx = result.transactions.attest as Hex;
    const receipts = attestTx ? await ctx.arc.getTransactionReceipt({ hash: attestTx }).catch(() => null) : null;
    const receiptLog = receipts?.logs
      .map((log) => {
        try {
          return decodeEventLog({ abi: [EXECUTION_RECEIPT], data: log.data, topics: log.topics, strict: false });
        } catch {
          return null;
        }
      })
      .find((decoded) => decoded?.eventName === "ExecutionReceipt");
    const eventId = receiptLog ? String((receiptLog.args as { eventId?: string }).eventId ?? "") : "";
    result.chain.receipt = eventId ? { eventId, tx: attestTx, action: Number((receiptLog?.args as { action?: number })?.action ?? 0) } : null;

    // The receipt is rendered by the agreement's event feed, not the stage page.
    await gotoWhenReady(page, mirror.url, `app/agreements/${agreementId}`);
    // The receipt is indexed from the Arc log by the service, so it appears on the page a poll or two
    // after the attestation mines. Poll for it (as every other cross-system step here does) instead
    // of sampling one 2.5s window and calling a slow index a missing receipt.
    const receiptShown = attestTx
      ? await poll(
          async () => {
            // Reload each round: the agreement page renders the feed it fetched, and the receipt is
            // indexed from the Arc log a poll or two after the attestation mines. A judge who opens
            // the page once sees the receipt; this loop is the judge refreshing.
            await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
            await page.waitForTimeout(2_000);
            const text = await page.locator("main").innerText().catch(() => "");
            // The feed renders `receipt {txHash.slice(0, 8)}…`, so match the rendering, not 8 hex chars.
            return text.toLowerCase().includes(attestTx.slice(0, 8).toLowerCase()) && /receipt/i.test(text)
              ? text
              : undefined;
          },
          60_000,
          3_000,
        )
      : undefined;
    const agreementText = receiptShown?.value ?? (await page.locator("main").innerText().catch(() => ""));
    const shown = Boolean(receiptShown?.value);
    result.ui.receiptVisible = /receipt/i.test(agreementText) && shown;
    result.ui.paymentTx = shown ? attestTx : "";
    const stageBadge = await page.locator("main").innerText();
    result.ui.stageStates.push(/PAID/i.test(stageBadge) || /Settled/i.test(stageBadge) ? "PAID" : "not PAID");
    record(
      "receipt",
      Boolean(result.chain.receipt) && result.ui.receiptVisible,
      `attestation tx ${attestTx} carries ExecutionReceipt${eventId ? ` eventId ${eventId}` : " (none decoded)"}; the agreement page ${result.ui.receiptVisible ? "shows" : "does NOT show"} that tx as a receipt`,
      await shot("8-receipt"),
    );

    result.chain.stageStates = [Number((await stage(agreementId, STAGE))[0])];
    result.chain.payerAfter = formatEther(await ctx.arc.getBalance({ address: actors.payer.address }));
    result.chain.payeeAfter = formatEther(await ctx.arc.getBalance({ address: actors.payee.address }));
    result.walletMethods = [...wallet.methods];
    result.ok = result.steps.every((step) => step.ok) && result.chain.stageStates[0] === 4 && Boolean(result.chain.receipt);
    if (pageErrors.length) record("page errors", false, pageErrors.slice(0, 3).join(" | "));
    result.ok = result.ok && pageErrors.length === 0;
    return result;
  } catch (error) {
    const visible = await page.locator("main").innerText().catch(() => "");
    record("stopped", false, `${(error as Error).message.slice(0, 400)} — page said: ${visible.replace(/\s+/g, " ").slice(0, 500)}`, await shot("failed"));
    result.walletMethods = [...wallet.methods];
    result.chain.payerAfter = await ctx.arc.getBalance({ address: actors.payer.address }).then(formatEther).catch(() => "");
    result.error = (error as Error).message;
    return result;
  } finally {
    await browser.close().catch(() => undefined);
    await mirror.close().catch(() => undefined);
  }
}

/** Chain poll that also watches the console's transaction dialog, so a refusal is reported at once. */
async function waitForChain(page: Page, check: () => Promise<boolean>, timeoutMs: number): Promise<{ ok: boolean; dialogError: string }> {
  const deadline = Date.now() + timeoutMs;
  let dialogError = "";
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return { ok: true, dialogError };
    const dialog = await page.locator('[role="dialog"], [data-state="open"]').first().innerText().catch(() => "");
    const failed = /transaction failed[\s\S]{0,240}?(?=\n\s*close|$)/i.exec(dialog) ?? /transaction failed[\s\S]{0,200}/i.exec(await page.locator("body").innerText().catch(() => ""));
    if (failed) {
      dialogError = failed[0].replace(/\s+/g, " ").trim().slice(0, 300);
      return { ok: false, dialogError };
    }
    await sleep(1500);
  }
  return { ok: false, dialogError };
}

/** The index can lag a registration by a minute; a stage route then renders "Stage not found". */
async function gotoWhenReady(page: Page, home: string, path: string): Promise<void> {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    await page.goto(`${home}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
    await page.waitForTimeout(2500);
    const text = await page.locator("main").innerText().catch(() => "");
    if (!/stage not found/i.test(text)) return;
    await page.waitForTimeout(5000);
  }
  throw new Error(`the console kept reporting "Stage not found" for ${path}`);
}

/** A settled transaction leaves a modal that marks the rest of the page aria-hidden. */
async function dismiss(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const dialog = page.locator('[role="dialog"]:visible').first();
    if (!(await dialog.isVisible().catch(() => false))) break;
    const close = dialog.getByRole("button", { name: /^close$/i }).first();
    if (await close.isVisible().catch(() => false)) await close.click().catch(() => undefined);
    else await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(500);
  }
}

async function connectWallet(page: Page): Promise<void> {
  const connect = page.getByRole("button", { name: /^connect wallet$/i }).first();
  if (await connect.isVisible().catch(() => false)) {
    await connect.click();
    await page.waitForTimeout(1200);
    const stillDisconnected = await page.getByRole("button", { name: /^connect wallet$/i }).first().isVisible().catch(() => false);
    if (stillDisconnected) throw new Error("the console still shows Connect wallet after the injected wallet approved eth_requestAccounts");
  }
}

async function persona(page: Page, role: "Client" | "Contractor" | "Verifier", home?: string): Promise<void> {
  const control = () => page.getByRole("button", { name: new RegExp(`^${role}$`, "i") }).first();
  if (!(await control().isVisible().catch(() => false)) && home) {
    await page.goto(`${home}app`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await control().waitFor({ timeout: 30_000 });
  }
  if (!(await control().isVisible().catch(() => false))) {
    throw new Error(`the persona switcher has no ${role} control on this page`);
  }
  await control().click();
  await page.waitForTimeout(400);
}

export type { Browser, BrowserContext, Mirror, WalletBridge };
