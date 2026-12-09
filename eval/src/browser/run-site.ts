/**
 * Browser checks against the deployed console. Prints one JSON line so the runner can consume it.
 *
 *   tsx src/browser/run-site.ts --mode a11y|viewport|flows --base <url> --sandbox <agreementId> --out <dir>
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "playwright";

const args = process.argv.slice(2);
const arg = (name: string, fallback = "") => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};

const mode = arg("mode", "a11y");
const base = arg("base", "https://etvjay.github.io/mainspring/").replace(/\/?$/, "/");
const sandbox = arg("sandbox", "0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505");
const out = arg("out", join(process.cwd(), "runs", "browser"));
const contractor = arg("contractor", "");
const verifier = arg("verifier", "");
mkdirSync(out, { recursive: true });

// The console lives under /app in the landing-page build; the legacy paths redirect.
const routes = [
  { path: "", name: "landing" },
  { path: "app", name: "dashboard" },
  { path: "app/agreements/new", name: "new agreement" },
  { path: `app/agreements/${sandbox}`, name: "agreement" },
  { path: `app/agreements/${sandbox}/stages/0`, name: "stage" },
  { path: `app/agreements/${sandbox}/stages/0/evidence`, name: "evidence upload" },
  { path: `app/agreements/${sandbox}/stages/0/verify`, name: "verify" },
  { path: "app/chain", name: "chain state" },
  { path: "app/reviewers", name: "reviewers" },
];

interface PageProblem {
  route: string;
  error?: string;
  consoleErrors: string[];
  failedRequests: string[];
}

async function visit(page: Page, path: string): Promise<PageProblem> {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const onConsole = (message: { type: () => string; text: () => string }) => {
    if (message.type() === "error") consoleErrors.push(message.text().slice(0, 240));
  };
  const onFailed = (response: { status: () => number; url: () => string }) => {
    if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url().slice(0, 160)}`);
  };
  page.on("console", onConsole);
  page.on("response", onFailed);
  try {
    await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForTimeout(1800);
    return { route: path || "/", consoleErrors, failedRequests };
  } catch (error) {
    return { route: path || "/", error: error instanceof Error ? error.message : String(error), consoleErrors, failedRequests };
  } finally {
    page.off("console", onConsole);
    page.off("response", onFailed);
  }
}

async function a11y(): Promise<void> {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pages: Array<Record<string, unknown>> = [];
  for (const route of routes) {
    const page = await context.newPage();
    const problem = await visit(page, route.path);
    let violations: Array<{ id: string; impact: string | null; nodes: number }> = [];
    let error = problem.error;
    try {
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      violations = result.violations.map((v) => ({ id: v.id, impact: v.impact ?? null, nodes: v.nodes.length }));
    } catch (e) {
      error = `axe failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    pages.push({
      route: route.name,
      path: route.path || "/",
      critical: violations.filter((v) => v.impact === "critical").length,
      serious: violations.filter((v) => v.impact === "serious").length,
      violations,
      error,
      consoleErrors: problem.consoleErrors.slice(0, 3),
      failedRequests: problem.failedRequests.slice(0, 3),
    });
    await page.close();
  }
  await browser.close();
  console.log(JSON.stringify({ pages }));
}

async function viewport(): Promise<void> {
  const browser = await chromium.launch();
  const pages: Array<Record<string, unknown>> = [];
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1 });
    for (const route of routes) {
      const page = await context.newPage();
      const problem = await visit(page, route.path);
      let overflowPx = -1;
      try {
        overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      } catch {
        /* blank page */
      }
      const file = join(out, `${route.name.replace(/\s+/g, "-")}-${width}.png`);
      await page.screenshot({ path: file, fullPage: false }).catch(() => undefined);
      pages.push({ route: route.name, path: route.path || "/", width, overflowPx, screenshot: file, error: problem.error, consoleErrors: problem.consoleErrors.slice(0, 2) });
      await page.close();
    }
    await context.close();
  }
  await browser.close();
  console.log(JSON.stringify({ pages }));
}

/** Three judge-facing flows, each driven until it completes or hits the exact step that stops it. */
async function flows(): Promise<void> {
  const browser = await chromium.launch();
  const results: Array<{ name: string; ok: boolean; detail: string; screenshots: string[]; steps: string[] }> = [];

  const newContext = () => browser.newContext({ viewport: { width: 1440, height: 900 } });

  // Flow 1: book — example agreement, then the primary Book action.
  {
    const context = await newContext();
    const page = await context.newPage();
    const steps: string[] = [];
    const shots: string[] = [];
    await visit(page, "app/agreements/new");
    steps.push(`loaded /app/agreements/new (h1 "${(await page.locator("h1").first().textContent({ timeout: 15_000 }).catch(() => "")) ?? ""}")`);
    let detail = "";
    const personaClient = page.getByRole("button", { name: /^client$/i }).first();
    if (await personaClient.isVisible().catch(() => false)) await personaClient.click().catch(() => undefined);
    await page.getByRole("button", { name: /load example/i }).click({ timeout: 10_000 }).catch(() => steps.push("no 'Load example' button"));
    await page.waitForTimeout(1500);
    if (contractor && verifier) {
      const addressInputs = page.locator('input[placeholder="0x…"]');
      const count = await addressInputs.count();
      if (count >= 1) await addressInputs.nth(0).fill(contractor).catch(() => undefined);
      if (count >= 2) await addressInputs.nth(1).fill(verifier).catch(() => undefined);
      steps.push(`filled ${Math.min(count, 2)} address field(s) from the deployment handoff`);
    }
    // The public token caps a single agreement at 5 USDC; the example template totals 15,500, so a
    // judge who presses Create draft without editing the amounts is refused. Record that, then run
    // the flow the way a judge would with a small engagement.
    const draftStatuses: number[] = [];
    const draftBodies: string[] = [];
    const onResponse = (response: { url: () => string; status: () => number; text: () => Promise<string> }) => {
      if (response.url().includes("/api/agreements/draft")) {
        draftStatuses.push(response.status());
        void response.text().then((t) => draftBodies.push(t.slice(0, 200))).catch(() => undefined);
      }
    };
    page.on("response", onResponse);
    const exampleAmounts: string[] = [];
    const inputs = page.locator("input");
    const inputCount = await inputs.count();
    for (let i = 0; i < inputCount; i++) {
      const value = await inputs.nth(i).inputValue().catch(() => "");
      if (/^\d{3,}$/.test(value)) exampleAmounts.push(value);
    }
    const book = page.getByRole("button", { name: /create draft|^book\b/i });
    const bookVisible = await book.isVisible().catch(() => false);
    steps.push(`primary action visible: ${bookVisible}; example stage amounts: ${exampleAmounts.join(", ") || "(none)"}`);
    if (bookVisible && exampleAmounts.length) {
      await book.click().catch(() => undefined);
      await page.waitForTimeout(3000);
      steps.push(`draft with the template amounts -> HTTP ${draftStatuses.at(-1) ?? "no request"}`);
      const body = draftBodies.at(-1) ?? "";
      if (draftStatuses.at(-1) === 400) steps.push(`template refusal: ${body.replace(/\s+/g, " ").slice(0, 140)}`);
      // re-do it with amounts a judge can actually book under the public cap
      for (let i = 0; i < inputCount; i++) {
        const value = await inputs.nth(i).inputValue().catch(() => "");
        if (/^\d{3,}$/.test(value)) await inputs.nth(i).fill("0.5").catch(() => undefined);
      }
      await page.waitForTimeout(600);
    }
    if (bookVisible) {
      await book.click().catch(() => undefined);
      await page.waitForTimeout(6000);
    }
    page.off("response", onResponse);
    const finalUrl = page.url();
    const blockedMessage = (await page.locator("body").innerText()).match(/[^\n]*(no party token|cannot send writes|insufficient|enter the)[^\n]*/i);
    const drafted = /\/app\/agreements\/0x/i.test(finalUrl) && draftStatuses.at(-1) === 200;
    if (blockedMessage) detail = blockedMessage[0].trim().slice(0, 160);
    else if (drafted) detail = `draft created under the public cap; console moved to ${finalUrl.replace(base, "/")}`;
    else if (draftStatuses.length) detail = `draft requests returned ${draftStatuses.join(", ")}`;
    steps.push(`after Create draft: url=${finalUrl.replace(base, "/")} statuses=${draftStatuses.join(",") || "none"}`);
    const shot = join(out, "flow-book.png");
    await page.screenshot({ path: shot, fullPage: false }).catch(() => undefined);
    shots.push(shot);
    const ok = bookVisible && drafted;
    results.push({ name: "book", ok, detail, screenshots: shots, steps });
    await context.close();
  }

  // Flow 2: stage — open the sandbox stage and reach the evidence submission step.
  {
    const context = await newContext();
    const page = await context.newPage();
    const steps: string[] = [];
    await visit(page, `app/agreements/${sandbox}/stages/0`);
    const contractor = page.getByRole("button", { name: /^contractor$/i }).first();
    if (await contractor.isVisible().catch(() => false)) {
      await contractor.click().catch(() => undefined);
      await page.waitForTimeout(1200);
      steps.push("switched persona to Contractor");
    }
    const body = await page.locator("body").innerText();
    const notFound = /(stage not found|not part of this agreement|no stage under that id)/i.exec(body);
    const upload = await page.getByRole("link", { name: /evidence|upload|submit/i }).first().isVisible().catch(() => false);
    const submit = await page.getByRole("button", { name: /submit|attach|upload/i }).first().isVisible().catch(() => false);
    steps.push(`stage page reached: ${body.includes("sandbox") || body.toLowerCase().includes("stage")}`);
    steps.push(`evidence route visible: ${upload}, submit control visible: ${submit}`);
    if (notFound) steps.push(`stage page renders: "${body.split("\n").filter((l) => notFound[0].toLowerCase().startsWith(l.trim().toLowerCase()) || l.toLowerCase().includes(notFound[0].toLowerCase().slice(0, 12)))[0] ?? notFound[0]}"`);
    const detail = notFound ? `the stage page reports "${notFound[0]}"` : upload || submit ? "evidence entry point present" : "no evidence entry point on the stage page";
    const shot = join(out, "flow-stage.png");
    await page.screenshot({ path: shot, fullPage: false }).catch(() => undefined);
    results.push({ name: "stage", ok: upload || submit, detail, screenshots: [shot], steps });
    await context.close();
  }

  // Flow 3: verify — the verifier's evaluate/sign surface.
  {
    const context = await newContext();
    const page = await context.newPage();
    const steps: string[] = [];
    await visit(page, `app/agreements/${sandbox}/stages/0/verify`);
    const verifierPersona = page.getByRole("button", { name: /^verifier$/i }).first();
    if (await verifierPersona.isVisible().catch(() => false)) {
      await verifierPersona.click().catch(() => undefined);
      await page.waitForTimeout(1200);
      steps.push("switched persona to Verifier");
    }
    const body = await page.locator("body").innerText();
    const sign = await page.getByRole("button", { name: /sign|attest|approve|connect/i }).first().isVisible().catch(() => false);
    const needsWallet = /wallet|connect/i.test(body);
    steps.push(`verify page reached: ${!body.toLowerCase().includes("not found")}`);
    steps.push(`signing control visible: ${sign}; wallet required: ${needsWallet}`);
    const shot = join(out, "flow-verify.png");
    await page.screenshot({ path: shot, fullPage: false }).catch(() => undefined);
    results.push({ name: "verify", ok: sign && !needsWallet, detail: sign ? (needsWallet ? "the verify surface needs a browser wallet to sign, which the harness cannot provide" : "signing surface present") : "no signing control", screenshots: [shot], steps });
    await context.close();
  }

  await browser.close();
  console.log(JSON.stringify({ flows: results }));
}

const main = async () => {
  if (mode === "a11y") return a11y();
  if (mode === "viewport") return viewport();
  return flows();
};
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
