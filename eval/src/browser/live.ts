/**
 * Live-surface walk for the criteria the retired console driver cannot answer: E2 (is anything
 * invented presented as live?), E5 (is the evidence's provenance on screen, and is it true?) and
 * E6 (does the clause-first wizard actually advance?).
 *
 * It drives the published site as a stranger would — Chromium, no wallet, no injected keys — because
 * every one of these claims is about what a judge sees, not about what an API returns.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import type { Context } from "../context.ts";

export interface RouteRead {
  path: string;
  status: number;
  title: string;
  markers: string[];
  money: string[];
  text: string;
  screenshot?: string;
  error?: string;
}

export interface WizardRead {
  filled: boolean;
  advanced: boolean;
  stepHeading: string;
  clauseEchoed: boolean;
  stepsSeen: string[];
  screenshots: string[];
  error?: string;
}

export interface RecordRead {
  agreementId: string;
  settlementTx: string;
  evidenceHashes: string[];
  blobIds: string[];
  phases: Array<{ label: string; text: string }>;
  labelledRecorded: boolean;
  screenshots: string[];
  error?: string;
}

export interface LiveResult {
  generatedAt: string;
  site: string;
  routes: RouteRead[];
  wizard: WizardRead | null;
  record: RecordRead | null;
  error?: string;
}

const ROUTES = [
  { path: "", name: "landing" },
  { path: "app/", name: "overview" },
  { path: "app/create/", name: "create wizard" },
  { path: "app/demo/", name: "demo hub" },
  { path: "app/demo/watch/", name: "recorded demo" },
  { path: "app/demo/participate/", name: "participate" },
  { path: "app/agreements/", name: "agreements" },
  { path: "app/juror/", name: "juror" },
  { path: "app/settings/", name: "settings" },
];

const MARKER = /(recorded|sample data|simulated|invented|stubbed|demo|read-only|playback)/i;
const HASH = /0x[0-9a-fA-F]{8,64}/g;
const BLOB = /\b[A-Za-z0-9_-]{43}\b/g;

export async function runLiveWalk(ctx: Context, artifactsDir: string): Promise<LiveResult> {
  mkdirSync(artifactsDir, { recursive: true });
  const result: LiveResult = { generatedAt: new Date().toISOString(), site: ctx.deployment.site, routes: [], wizard: null, record: null };
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();

    for (const route of ROUTES) {
      const url = `${ctx.deployment.site}${route.path}`;
      const shot = join(artifactsDir, `live-${route.name.replace(/\s+/g, "-")}.png`);
      try {
        const response = await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
        await page.waitForTimeout(1200);
        const text = await page.evaluate(() => document.body.innerText);
        await page.screenshot({ path: shot }).catch(() => undefined);
        result.routes.push({
          path: route.path || "/",
          status: response?.status() ?? 0,
          title: await page.title(),
          markers: [...new Set((text.match(MARKER) ? [text.match(MARKER)![0]] : []).concat(text.match(/RECORDED|SAMPLE|DEMO|READ-ONLY/gi) ?? []))].slice(0, 6),
          money: [...new Set(text.match(/\d[\d,]*\.\d{2}\s*USDC/g) ?? [])].slice(0, 4),
          text: text.replace(/\n{2,}/g, "\n").slice(0, 700),
          screenshot: shot,
        });
      } catch (error) {
        result.routes.push({ path: route.path || "/", status: 0, title: "", markers: [], money: [], text: "", error: (error as Error).message.slice(0, 200) });
      }
    }

    result.wizard = await walkWizard(page, artifactsDir);
    result.record = await walkRecord(page, artifactsDir);
  } catch (error) {
    result.error = (error as Error).message.slice(0, 300);
  } finally {
    await browser.close();
  }
  return result;
}

async function walkWizard(page: Page, artifactsDir: string): Promise<WizardRead> {
  const read: WizardRead = { filled: false, advanced: false, stepHeading: "", clauseEchoed: false, stepsSeen: [], screenshots: [] };
  const clause = `The contractor delivers a passing test suite of at least 12 tests by ${new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10)}.`;
  try {
    await page.goto("https://etvjay.github.io/mainspring/app/create/", { waitUntil: "networkidle", timeout: 60_000 });
    const textarea = page.locator("textarea").first();
    await textarea.waitFor({ state: "visible", timeout: 20_000 });
    const title = page.locator('input[type="text"]').first();
    if (await title.count()) await title.fill("Eval run — delivery of the test suite").catch(() => undefined);
    await textarea.fill(clause);
    read.filled = true;
    await page.waitForTimeout(600);

    const activeStep = () =>
      page.evaluate(() => {
        const el = document.querySelector('[aria-current="step"], .wiz-step[aria-current="true"], .wizard-step[aria-current="step"]');
        return (el?.textContent ?? "").trim().slice(0, 40);
      });
    const before = await page.evaluate(() => document.body.innerText);
    read.stepsSeen = [...new Set(before.match(/\b(Agreement|Parties|Proof|Escrow|Register)\b/g) ?? [])];
    const stepBefore = await activeStep();

    const next = page.getByRole("button", { name: /^Next/i }).first();
    if (await next.count()) {
      await next.click({ timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(1400);
    }
    const after = await page.evaluate(() => document.body.innerText);
    const stepAfter = await activeStep();
    read.stepHeading = `before "${stepBefore || "?"}" -> after "${stepAfter || "?"}"`;
    read.advanced = Boolean(stepAfter) && stepAfter !== stepBefore;
    if (!read.advanced) {
      // Without a stable aria-current, fall back to a visible change of the step heading.
      read.advanced = /What both sides sign|The two addresses|counterparty address|payer address/i.test(after) && !/What both sides sign|The two addresses|counterparty address|payer address/i.test(before);
    }
    // A textarea's value never appears in innerText, so read the field itself as well as the page.
    const values = await page.evaluate(() =>
      Array.from(document.querySelectorAll("textarea, input")).map((el) => (el as HTMLTextAreaElement).value ?? ""),
    );
    read.clauseEchoed = after.includes("12 tests") || values.some((v) => v.includes("12 tests"));
    const shot = join(artifactsDir, "live-wizard-step2.png");
    await page.screenshot({ path: shot }).catch(() => undefined);
    read.screenshots.push(shot);
  } catch (error) {
    read.error = (error as Error).message.slice(0, 240);
  }
  return read;
}

async function walkRecord(page: Page, artifactsDir: string): Promise<RecordRead> {
  const read: RecordRead = { agreementId: "", settlementTx: "", evidenceHashes: [], blobIds: [], phases: [], labelledRecorded: false, screenshots: [] };
  try {
    await page.goto("https://etvjay.github.io/mainspring/app/demo/watch/", { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForTimeout(1500);
    const first = await page.evaluate(() => document.body.innerText);
    read.labelledRecorded = /RECORDED|READ-ONLY|PLAYBACK/i.test(first);
    read.agreementId = (first.match(/AGREEMENT ID\n(0x[0-9a-fA-F]{64})/) ?? [])[1] ?? (first.match(/0x949b0c0b[0-9a-f]{56}/) ?? [""])[0];
    read.settlementTx = (first.match(/SETTLEMENT\n(0x[0-9a-fA-F]{64})/) ?? [])[1] ?? "";
    read.phases.push({ label: "phase 1", text: first.slice(0, 2200) });
    for (const hash of first.match(HASH) ?? []) if (!read.evidenceHashes.includes(hash)) read.evidenceHashes.push(hash);
    for (const blob of first.match(BLOB) ?? []) if (!read.blobIds.includes(blob)) read.blobIds.push(blob);

    const forward = page.getByRole("button", { name: "Next phase" }).first();
    for (let i = 0; i < 5; i++) {
      if (!(await forward.count())) break;
      await forward.click({ timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(500);
      const text = await page.evaluate(() => document.body.innerText);
      read.phases.push({ label: `phase ${i + 2}`, text: text.slice(0, 2200) });
      for (const hash of text.match(HASH) ?? []) if (!read.evidenceHashes.includes(hash)) read.evidenceHashes.push(hash);
      for (const blob of text.match(BLOB) ?? []) if (!read.blobIds.includes(blob)) read.blobIds.push(blob);
    }
    const shot = join(artifactsDir, "live-record-later-phase.png");
    await page.screenshot({ path: shot }).catch(() => undefined);
    read.screenshots.push(shot);
  } catch (error) {
    read.error = (error as Error).message.slice(0, 240);
  }
  return read;
}
