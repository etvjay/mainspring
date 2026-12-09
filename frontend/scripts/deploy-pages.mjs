#!/usr/bin/env node
// Builds the console for GitHub Pages and publishes it to the repository's
// gh-pages branch. The published build carries apiBase and, when one is
// issued, the draft-only public token — never a party or verifier token.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const frontend = resolve(import.meta.dirname, "..");
const handoff = process.env.CREW_HANDOFF ?? `${process.env.HOME}/.capy/drive/captain-captain/handoffs/chain.json`;
const repo = process.env.PAGES_REPO ?? "https://github.com/etvjay/mainspring.git";
const base = "/mainspring/";

const facts = JSON.parse(readFileSync(handoff, "utf8"));
const apiBase = process.env.API_BASE ?? facts.api.baseUrl;
const publicToken = process.env.API_TOKEN_PUBLIC ?? facts.api.auth.publicToken ?? null;
const demoToken = facts.api.auth.demoToken ?? null;
const demoAgreementId = facts.api.auth.demoScope?.agreementId ?? null;

execFileSync("pnpm", ["build"], {
  cwd: frontend,
  stdio: "inherit",
  env: { ...process.env, VITE_BASE: base, VITE_API_MODE: "http" },
});

const dist = join(frontend, "dist");
const row = {
  apiBase,
  ...(publicToken ? { publicToken } : {}),
  ...(demoToken ? { demoToken } : {}),
  ...(demoAgreementId ? { demoAgreementId } : {}),
};
writeFileSync(join(dist, "runtime-config.json"), `${JSON.stringify(row, null, 2)}\n`);
// GitHub Pages serves a static host: a deep link only survives if the host
// answers the unknown path with the app shell, which it does from 404.html.
writeFileSync(join(dist, ".nojekyll"), "");
cpSync(join(dist, "index.html"), join(dist, "404.html"));
console.log(`runtime config: apiBase ${apiBase}${publicToken ? ", draft-only public token" : ", no public token"}`);

const work = mkdtempSync(join(tmpdir(), "mainspring-pages-"));
const git = (...args) => execFileSync("git", args, { cwd: work, stdio: "inherit" });
git("init", "-q");
git("remote", "add", "origin", repo);
try {
  git("fetch", "-q", "--depth", "1", "origin", "gh-pages");
  git("checkout", "-q", "-b", "gh-pages", "FETCH_HEAD");
} catch {
  git("checkout", "-q", "-b", "gh-pages");
}
for (const name of readdirSync(work)) {
  if (name !== ".git") rmSync(join(work, name), { recursive: true, force: true });
}
cpSync(dist, work, { recursive: true });
git("add", "-A");
git("commit", "-q", "-m", `Publish console ${new Date().toISOString()}`);
git("push", "-q", "origin", "gh-pages");
rmSync(work, { recursive: true, force: true });
console.log(`deployed to https://etvjay.github.io${base}`);
