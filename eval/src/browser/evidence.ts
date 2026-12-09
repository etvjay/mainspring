/**
 * E5 — evidence risk is visible on a stage that has evidence: the blobId, the retention expiry and
 * a countdown, all on screen, and all agreeing with what the registry stores for that stage.
 *
 * The blobId is not on chain (only the commitment is), so the chain comparison is two-part: the
 * stage page must show the blobId the index holds for the stage, and the index's commitment must be
 * the hash `stages()` returns. The expiry is compared directly against `stages().evidenceExpiresAt`.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import type { Hex } from "viem";
import type { Context } from "../context.ts";
import { REGISTRY_ABI } from "../e2e.ts";

export interface EvidenceResult {
  ok: boolean;
  agreementId: string;
  stage: number;
  chain: { state: number; evidenceHash: string; evidenceExpiresAt: string; expiryAsDateIfMs: string };
  index: { blobId: string; evidenceHash: string; endEpoch: number; evidenceExpiresAt: string };
  ui: {
    blobIdVisible: boolean;
    epochLine: string;
    countdown: string;
    blobIdOnScreen: string;
    expiryLine: string;
    driver?: "countdown" | "epoch" | "none";
    /** The page names the registry's retention floor as the clock it is showing. */
    registryBasis?: boolean;
  };
  comparison: { blobMatchesIndex: boolean; commitmentMatchesChain: boolean; expiryMatchesChain: boolean; deltaDays: number | null };
  screenshot?: string;
  error?: string;
}

const DAY = 86_400_000;

/** "1d 05h 03m left" / "3h 12m 40s left" -> milliseconds, so the delta is measured, not assumed. */
export function parseCountdown(text: string): number | null {
  if (!text) return null;
  const part = (unit: string) => {
    const match = new RegExp(`(\\d+)\\s*${unit}(?![a-z])`, "i").exec(text);
    return match ? Number(match[1]) : 0;
  };
  const ms = part("d") * DAY + part("h") * 3_600_000 + part("m") * 60_000 + part("s") * 1_000;
  return ms > 0 ? ms : null;
}

export async function runEvidenceVisibility(
  ctx: Context,
  artifactsDir: string,
  target: { url: string; agreementId: string; stage?: number },
): Promise<EvidenceResult> {
  mkdirSync(artifactsDir, { recursive: true });
  const d = ctx.deployment;
  const stageId = target.stage ?? 0;
  const agreementId = target.agreementId as Hex;
  const result: EvidenceResult = {
    ok: false,
    agreementId,
    stage: stageId,
    chain: { state: -1, evidenceHash: "", evidenceExpiresAt: "", expiryAsDateIfMs: "" },
    index: { blobId: "", evidenceHash: "", endEpoch: 0, evidenceExpiresAt: "" },
    ui: { blobIdVisible: false, epochLine: "", countdown: "", blobIdOnScreen: "", expiryLine: "", driver: "none", registryBasis: false },
    comparison: { blobMatchesIndex: false, commitmentMatchesChain: false, expiryMatchesChain: false, deltaDays: null },
  };

  const onchain = (await ctx.arc.readContract({ address: d.registry, abi: REGISTRY_ABI, functionName: "stages", args: [agreementId, stageId] })) as unknown as readonly unknown[];
  result.chain = {
    state: Number(onchain[0]),
    evidenceHash: String(onchain[2]),
    evidenceExpiresAt: String(onchain[3]),
    expiryAsDateIfMs: Number(onchain[3]) > 1_000_000_000_000 ? new Date(Number(onchain[3])).toISOString() : new Date(Number(onchain[3]) * 1000).toISOString(),
  };
  const detail = (await fetch(`${d.apiBase}/api/agreements/${agreementId}`).then((r) => r.json())) as {
    milestones?: Array<{ id: number; blobId?: string; evidenceHash?: string; endEpoch?: number; evidenceExpiresAt?: number }>;
  };
  const milestone = detail.milestones?.find((m) => m.id === stageId);
  result.index = {
    blobId: milestone?.blobId ?? "",
    evidenceHash: milestone?.evidenceHash ?? "",
    endEpoch: Number(milestone?.endEpoch ?? 0),
    evidenceExpiresAt: String(milestone?.evidenceExpiresAt ?? ""),
  };

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript({ content: "globalThis.__name = globalThis.__name || function (f) { return f; };" });
  try {
    await page.goto(`${target.url}app/agreements/${agreementId}/stages/${stageId}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.locator("main").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(4000);
    const read = await page.evaluate(`(() => {
      const text = (document.querySelector('main') || document.body).innerText || '';
      return { text };
    })()`).catch(() => ({ text: "" })) as { text: string };
    const text = read.text;
    const epochLine = /epoch\s+(\d+)\s*·\s*(\d+)\s*left/i.exec(text)?.[0] ?? "";
    const countdown = /((\d+d\s+)?\d+h\s+\d+m|\d+m\s+\d+s|\d+d\s+\d+h)\s+left/i.exec(text)?.[0] ?? "";
    const expired = /\bexpired\b/i.test(text);
    const blobLine = result.index.blobId && text.includes(result.index.blobId) ? result.index.blobId : "";
    result.ui = {
      blobIdVisible: Boolean(blobLine),
      blobIdOnScreen: blobLine,
      epochLine,
      countdown: countdown || (expired ? "expired" : ""),
      expiryLine: /(latest expiry|expiry epoch|expires)[^\n]*/i.exec(text)?.[0]?.slice(0, 120) ?? "",
    };

    // The displayed expiry is whatever the page presents as time left. The console counts down to
    // the registry's evidenceExpiresAt, so the countdown text is the measurement; an epoch-count
    // line is only the fallback for a build that still lets Walrus epochs drive a timer.
    const chainExpiry = Number(onchain[3]) > 1_000_000_000_000 ? Number(onchain[3]) : Number(onchain[3]) * 1000;
    const remainingEpochs = Number(/epoch\s+\d+\s*·\s*(\d+)\s*left/i.exec(text)?.[1] ?? NaN);
    const countdownMs = Number.isFinite(remainingEpochs) ? null : parseCountdown(countdown);
    const driver: "countdown" | "epoch" | "none" =
      countdownMs !== null ? "countdown" : Number.isFinite(remainingEpochs) ? "epoch" : "none";
    const displayedExpiry =
      countdownMs !== null
        ? Date.now() + countdownMs
        : Number.isFinite(remainingEpochs)
          ? Date.now() + remainingEpochs * DAY
          : null;
    const deltaDays = displayedExpiry === null ? null : (displayedExpiry - chainExpiry) / DAY;
    result.ui.registryBasis = /registry'?s? (retention )?floor|evidenceExpiresAt/i.test(text);
    result.ui.driver = driver;
    result.comparison = {
      blobMatchesIndex: Boolean(blobLine) && blobLine === result.index.blobId,
      commitmentMatchesChain: Boolean(result.index.evidenceHash) && result.index.evidenceHash.toLowerCase() === result.chain.evidenceHash.toLowerCase(),
      expiryMatchesChain: deltaDays !== null && Math.abs(deltaDays) <= 1,
      deltaDays: deltaDays === null ? null : Number(deltaDays.toFixed(1)),
    };
    result.screenshot = join(artifactsDir, "e5-stage.png");
    await page.screenshot({ path: result.screenshot, fullPage: false }).catch(() => undefined);
  } catch (error) {
    result.error = (error as Error).message.slice(0, 400);
  } finally {
    await page.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }

  result.ok =
    result.ui.blobIdVisible &&
    result.comparison.blobMatchesIndex &&
    result.comparison.commitmentMatchesChain &&
    Boolean(result.ui.epochLine || result.ui.expiryLine) &&
    Boolean(result.ui.countdown) &&
    Boolean(result.ui.registryBasis) &&
    result.comparison.expiryMatchesChain;
  return result;
}
