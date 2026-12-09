/**
 * E2 — every simulated surface is labelled. The published build is live and sample data is opt-in
 * by name, so this builds the console with `VITE_API_MODE=mock`, serves that build, and walks the
 * surfaces that render invented values. Each surface must carry a visible marker saying the data is
 * simulated, and must actually be rendering sample values (an empty page cannot pass).
 */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import type { Context } from "../context.ts";
import { run } from "../util.ts";
import { serveBuild } from "./mirror.ts";
import { sha256 } from "../util.ts";

export interface SimulatedSurface {
  surface: string;
  path: string;
  ok: boolean;
  marker: string;
  markerElement: string;
  sampleValue: string;
  screenshot?: string;
}

export interface SimulatedResult {
  ok: boolean;
  build: { outDir: string; bundle: string; bundleSha256: string; env: string; exitCode: number };
  surfaces: SimulatedSurface[];
  error?: string;
}

const SURFACES = [
  { surface: "dashboard KPIs and agreement book", path: "app" },
  { surface: "agreement detail", path: "app/agreements/agr_2401" },
  { surface: "stage workbench", path: "app/agreements/agr_2401/stages/0" },
  { surface: "evidence upload", path: "app/agreements/agr_2401/stages/0/evidence" },
  { surface: "receipts", path: "app/agreements/agr_2398/stages/1" },
];

const MARKER = /(sample data|simulated|invented|stubbed|mock data|canned data)/i;
const MONEY = /(\d[\d,]*\.\d{2}\s*(USDC|USD)?)|USDC/;

/** Builds the mock-mode console. Returns the directory so the caller can serve or inspect it. */
export async function buildMockConsole(ctx: Context, outDir: string): Promise<{ exitCode: number; env: string; out: string }> {
  mkdirSync(outDir, { recursive: true });
  const env = { VITE_API_MODE: "mock", VITE_BASE: "/mainspring/", VITE_SIMULATE_TX: "false" };
  const result = await run("pnpm", ["--filter", "@mainspring/console", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir"], {
    cwd: ctx.root,
    env,
    timeoutMs: 600_000,
  });
  return {
    exitCode: result.code,
    env: Object.entries(env).map(([k, v]) => `${k}=${v}`).join(" "),
    out: `${result.stdout}\n${result.stderr}`.trim().slice(-800),
  };
}

export async function runSimulatedMarking(ctx: Context, artifactsDir: string): Promise<SimulatedResult> {
  const outDir = join(ctx.paths.runs, "mock-build");
  const built = await buildMockConsole(ctx, outDir);
  const result: SimulatedResult = {
    ok: false,
    build: { outDir, bundle: "", bundleSha256: "", env: built.env, exitCode: built.exitCode },
    surfaces: [],
  };
  if (built.exitCode !== 0) {
    result.error = `the mock build failed (exit ${built.exitCode}): ${built.out}`;
    return result;
  }

  const served = await serveBuild({ distDir: outDir, apiBase: ctx.deployment.apiBase, tokens: {}, basePath: "/mainspring" });
  result.build.bundle = served.bundle;
  result.build.bundleSha256 = sha256(readFileSync(join(outDir, served.bundle)));

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript({ content: "globalThis.__name = globalThis.__name || function (f) { return f; };" });
  try {
    for (const surface of SURFACES) {
      await page.goto(`${served.url}${surface.path}`, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
      await page.waitForTimeout(2500);
      const probe = await page.evaluate(`(() => {
        const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';
        const text = document.body.innerText || '';
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let markerEl = null;
        while (walker.nextNode()) {
          const el = walker.currentNode;
          if (!visible(el)) continue;
          if (el.children && el.children.length > 3) continue;
          const own = (el.innerText || '').trim();
          if (own.length > 0 && own.length < 220 && ${MARKER}.test(own)) { markerEl = el; break; }
        }
        return {
          text: text.slice(0, 4000),
          marker: markerEl ? (markerEl.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 200) : '',
          markerElement: markerEl ? markerEl.tagName.toLowerCase() + (markerEl.getAttribute('role') ? '[' + markerEl.getAttribute('role') + ']' : '') : '',
        };
      })()`).catch(() => ({ text: "", marker: "", markerElement: "" })) as { text: string; marker: string; markerElement: string };
      const sampleValue = /(\d[\d,]*\.\d{2})/.exec(probe.text)?.[1] ?? (/USDC/.test(probe.text) ? "USDC label" : "");
      const file = join(artifactsDir, `e2-${surface.surface.replace(/\s+/g, "-")}.png`);
      await page.screenshot({ path: file, fullPage: false }).catch(() => undefined);
      const ok = probe.marker.length > 0 && Boolean(sampleValue);
      result.surfaces.push({
        surface: surface.surface,
        path: surface.path,
        ok,
        marker: probe.marker,
        markerElement: probe.markerElement,
        sampleValue: sampleValue ? (MONEY.test(sampleValue) || sampleValue === "USDC label" ? sampleValue : `${sampleValue}`) : "",
        screenshot: file,
      });
    }
  } finally {
    await page.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    await served.close();
  }
  result.ok = result.surfaces.length === SURFACES.length && result.surfaces.every((surface) => surface.ok);
  return result;
}
