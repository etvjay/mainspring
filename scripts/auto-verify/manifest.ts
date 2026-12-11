/**
 * Evidence for a CI run: the files that were tested, their hashes and sizes, and the metrics the
 * policy rule reads. The manifest is built by the same job that ran the tests, so the commitment and
 * the claim cannot drift apart.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { EvidenceManifest } from "@mainspring/shared";
import { buildManifest } from "../../backend/src/evidence/manifest.ts";

export interface FileEntry {
  path: string;
  size: number;
  sha256: string;
}

export interface TestTotals {
  passed: number;
  failed: number;
  files: number;
}

const SKIP_DIRS = new Set(["node_modules", "dist", "out", "cache", "lib", ".git", "coverage"]);

function walk(root: string, target: string, files: FileEntry[]): void {
  const absolute = join(root, target);
  if (!existsSync(absolute)) throw new Error(`evidence path does not exist: ${target}`);
  const stat = statSync(absolute);
  if (stat.isFile()) {
    files.push({
      path: relative(root, absolute).split(sep).join("/"),
      size: stat.size,
      sha256: createHash("sha256").update(readFileSync(absolute)).digest("hex"),
    });
    return;
  }
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(root, join(target, entry.name), files);
    } else if (entry.isFile()) {
      const file = join(absolute, entry.name);
      files.push({
        path: relative(root, file).split(sep).join("/"),
        size: statSync(file).size,
        sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
      });
    }
  }
}

/** Every file under the configured paths, sorted, so the same tree hashes the same way. */
export function collectFiles(root: string, paths: string[]): FileEntry[] {
  const files: FileEntry[] = [];
  for (const path of paths) walk(root, path, files);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** `vitest run --reporter=json` report. */
export function parseVitestReport(path: string): TestTotals {
  const report = JSON.parse(readFileSync(path, "utf8")) as {
    numPassedTests?: number;
    numFailedTests?: number;
    numTotalTestSuites?: number;
    testResults?: unknown[];
  };
  return {
    passed: Number(report.numPassedTests ?? 0),
    failed: Number(report.numFailedTests ?? 0),
    files: Number(report.numTotalTestSuites ?? report.testResults?.length ?? 0),
  };
}

/**
 * `forge test --json` report: one object per suite, keyed by "file:Contract", holding that suite's
 * tests under `test_results`. A flat suite map is accepted too so an older forge still parses.
 */
export function parseForgeReport(path: string): TestTotals {
  const report = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  let passed = 0;
  let failed = 0;
  let files = 0;
  for (const suite of Object.values(report)) {
    if (!suite || typeof suite !== "object") continue;
    const container = suite as { test_results?: Record<string, unknown> };
    const tests = (container.test_results ?? suite) as Record<string, unknown>;
    const results = Object.values(tests).filter(
      (entry): entry is { status?: string } =>
        Boolean(entry) && typeof entry === "object" && "status" in (entry as object),
    );
    if (results.length === 0) continue;
    files += 1;
    for (const result of results) {
      if (result.status === "Success") passed += 1;
      else failed += 1;
    }
  }
  return { passed, failed, files };
}

export function sumTotals(...totals: TestTotals[]): TestTotals {
  return totals.reduce(
    (acc, total) => ({
      passed: acc.passed + total.passed,
      failed: acc.failed + total.failed,
      files: acc.files + total.files,
    }),
    { passed: 0, failed: 0, files: 0 },
  );
}

export interface ManifestInput {
  agreementId: `0x${string}`;
  milestoneId: number;
  submittedBy: string;
  commit: string;
  /** Commit timestamp in ISO-8601, so re-running the same commit produces the same manifest. */
  submittedAt: string;
  files: FileEntry[];
  tests: TestTotals;
}

export function buildCiManifest(input: ManifestInput): EvidenceManifest {
  const kilobytes = input.files.reduce((sum, file) => sum + file.size, 0) / 1024;
  return buildManifest({
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    submittedBy: input.submittedBy,
    submittedAt: input.submittedAt,
    deliverables: input.files.map((file) => file.path),
    metrics: {
      testsPassing: input.tests.passed,
      testsFailing: input.tests.failed,
      testFiles: input.tests.files,
      filesHashed: input.files.length,
      kilobytes: Number(kilobytes.toFixed(1)),
      commit: input.commit,
    },
    attachments: input.files.map((file) => `${file.path} sha256=${file.sha256} size=${file.size}`),
  });
}
