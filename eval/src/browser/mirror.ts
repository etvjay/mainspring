/**
 * The console under test is the *published* bundle, not a local rebuild. This module downloads
 * exactly the files GitHub Pages serves, records their hashes, and serves those bytes from
 * localhost so the harness can pair them with a runtime-config that holds the deployment's
 * party/verifier tokens (which the public copy deliberately omits).
 *
 * Nothing is rewritten: the bundle is byte-identical to what a judge downloads.
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

export interface Mirror {
  url: string;
  /** Path of the JS entry bundle, e.g. /mainspring/assets/index-DCKPXs5d.js */
  bundle: string;
  /** sha256 of the bytes this server hands the browser for `bundle`. */
  bundleSha256: string;
  /** sha256 of a second, independent download of the same URL at run time. */
  publishedSha256: string;
  /** Names of the runtime-config keys present (values never leave this process). */
  configKeys: string[];
  fetchedAt: string;
  fileCount: number;
  close(): Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function get(url: string): Promise<Buffer> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Every asset the entry HTML and its stylesheets reference, so nothing 404s during a run. */
function assetPaths(html: string, css: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|svg|png|ico|woff2))"/g)) found.add(match[1]!);
  for (const match of css.matchAll(/url\((\/[^)]+\.woff2)\)/g)) found.add(match[1]!);
  return [...found];
}

export async function servePublishedBundle(options: {
  site: string;
  apiBase: string;
  tokens: Record<string, string>;
  port?: number;
}): Promise<Mirror> {
  const site = options.site.endsWith("/") ? options.site : `${options.site}/`;
  const basePath = new URL(site).pathname.replace(/\/$/, "");
  const fetchedAt = new Date().toISOString();

  const html = await get(new URL("index.html", site).href).catch(() => get(site));
  const entry = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html.toString("utf8"))?.[1];
  if (!entry) throw new Error(`the published HTML at ${site} names no entry bundle`);

  const files = new Map<string, Buffer>();
  files.set("/index.html", html);
  const cssMatch = /assets\/(index-[A-Za-z0-9_-]+\.css)/.exec(html.toString("utf8"))?.[1];
  const css = cssMatch ? await get(new URL(`assets/${cssMatch}`, site).href).catch(() => Buffer.from("")) : Buffer.from("");
  for (const path of assetPaths(html.toString("utf8"), css.toString("utf8"))) {
    const name = path.slice(basePath.length + 1);
    files.set(`/${name}`, path.endsWith(".css") && css.length ? css : await get(new URL(path, new URL(site).origin).href));
  }

  const bundlePath = `/assets/${entry}`;
  const bundleBytes = files.get(bundlePath);
  if (!bundleBytes) throw new Error(`the entry bundle ${entry} was not among the published assets`);
  const bundleSha256 = sha(bundleBytes);
  // A second, independent download: if Pages is serving something else now, fail loudly rather
  // than score a build nobody intended to score.
  const publishedSha256 = sha(await get(new URL(`assets/${entry}`, site).href));

  const mirrorDir = join(import.meta.dirname, "..", "..", ".cache", "mirror");
  mkdirSync(mirrorDir, { recursive: true });
  for (const [path, bytes] of files) {
    const target = join(mirrorDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  const publishedConfig = await get(new URL("runtime-config.json", site).href)
    .then((bytes) => JSON.parse(bytes.toString("utf8")) as Record<string, unknown>)
    .catch(() => ({}) as Record<string, unknown>);
  const config: Record<string, unknown> = { ...publishedConfig, apiBase: options.apiBase, ...options.tokens };
  for (const key of Object.keys(config)) if (!config[key]) delete config[key];
  writeFileSync(join(mirrorDir, "runtime-config.json"), JSON.stringify(config, null, 2));

  const server = await listen(mirrorDir, (path) => {
    if (path.startsWith(`${basePath}/`)) return join(mirrorDir, path.slice(basePath.length + 1));
    return null;
  });
  const { url, close } = server;
  return {
    url: `${url}${basePath}/`,
    bundle: bundlePath,
    bundleSha256,
    publishedSha256,
    configKeys: Object.keys(config),
    fetchedAt,
    fileCount: files.size,
    close,
  };
}

/** Serve a locally built console (frontend/dist) with the deployment's runtime-config. */
export async function serveBuild(options: {
  distDir: string;
  apiBase: string;
  tokens: Record<string, string>;
  basePath?: string;
}): Promise<{ url: string; bundle: string; bundleSha256: string; configKeys: string[]; close: () => Promise<void> }> {
  const basePath = options.basePath ?? "/mainspring";
  const config: Record<string, unknown> = { apiBase: options.apiBase, ...options.tokens };
  for (const key of Object.keys(config)) if (!config[key]) delete config[key];
  const configPath = join(options.distDir, "runtime-config.json");
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  const html = readFileSync(join(options.distDir, "index.html"), "utf8");
  const entry = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? "";
  const bundleSha256 = entry ? sha(readFileSync(join(options.distDir, "assets", entry))) : "";
  const server = await listen(options.distDir, (path) => {
    if (path.startsWith(`${basePath}/`)) return join(options.distDir, path.slice(basePath.length + 1));
    return null;
  });
  return { url: `${server.url}${basePath}/`, bundle: `/assets/${entry}`, bundleSha256, configKeys: Object.keys(config), close: server.close };
}

/** Static server with the SPA fallback the product relies on: unknown paths get index.html. */
export async function listen(
  root: string,
  override?: (path: string) => string | null,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer(async (request, response) => {
    const path = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
    const forced = override?.(path);
    const candidate = forced ?? join(root, path);
    const file = await readFile(candidate).catch(async () => {
      const ext = extname(path);
      if (ext) return null;
      return readFile(join(root, "index.html")).catch(() => null);
    });
    if (!file) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    response.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(candidate) || ".html"] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(file);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export { sha as sha256 };
