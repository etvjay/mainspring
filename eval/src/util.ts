import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

export interface ExecResult {
  code: number;
  signal: string | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  command: string;
}

const REDACTIONS = [
  /0x[0-9a-fA-F]{64,}/g, // private keys and long hex blobs are not evidence
  /(x-api-token["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]+/gi,
];

export function redact(text: string): string {
  return REDACTIONS.reduce((acc, re) => acc.replace(re, (m, prefix?: string) => (prefix ? `${prefix}[redacted]` : m.length > 80 ? `${m.slice(0, 12)}…[redacted]` : m)), text);
}

/** Keep output readable in a report: last N lines unless a head is more informative. */
export function excerpt(text: string, maxChars = 1400, from: "tail" | "head" = "tail"): string {
  const clean = redact(text).replace(/\u001b\[[0-9;]*m/g, "").trim();
  if (clean.length <= maxChars) return clean;
  return from === "head" ? `${clean.slice(0, maxChars)}\n…[truncated]` : `…[truncated]\n${clean.slice(-maxChars)}`;
}

export function run(
  command: string,
  args: string[],
  opts: { cwd?: string; env?: Record<string, string>; timeoutMs?: number; onLine?: (line: string) => void } = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ExecResult) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const started = Date.now();
    const envPath = `${process.env.HOME}/.foundry/bin:${process.env.HOME}/.local/bin:${process.env.PATH}`;
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...process.env, PATH: envPath, ...opts.env },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutMs ?? 600_000);
    const feed = (chunk: Buffer, sink: "out" | "err") => {
      const text = chunk.toString();
      if (sink === "out") stdout += text;
      else stderr += text;
      if (opts.onLine) for (const line of text.split("\n")) if (line.trim()) opts.onLine(line);
    };
    child.stdout.on("data", (c: Buffer) => feed(c, "out"));
    child.stderr.on("data", (c: Buffer) => feed(c, "err"));
    child.on("error", (error) => {
      clearTimeout(timer);
      finish({
        code: -1,
        signal: null,
        stdout,
        stderr: `${stderr}\n${error.message}`,
        durationMs: Date.now() - started,
        timedOut,
        command: `${command} ${args.join(" ")}`,
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      finish({
        code: code ?? -1,
        signal,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        timedOut,
        command: `${command} ${args.join(" ")}`,
      });
    });
  });
}

export async function which(binary: string): Promise<string | null> {
  const res = await run("sh", ["-lc", `command -v ${binary} || true`]);
  const found = res.stdout.trim().split("\n")[0];
  return found ? found : null;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function short(value: string, keep = 10): string {
  return value.length <= keep * 2 + 3 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function poll<T>(fn: () => Promise<T | undefined>, timeoutMs: number, intervalMs = 500): Promise<{ value?: T; waitedMs: number }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn().catch(() => undefined);
    if (value !== undefined) return { value, waitedMs: Date.now() - start };
    await sleep(intervalMs);
  }
  return { waitedMs: Date.now() - start };
}

/**
 * Arc's public RPC refuses `eth_getLogs` over a wide range (a few thousand blocks) and rate-limits
 * bursts. Every log read here is a bounded window sequence with a retry, never one unbounded call:
 * an unbounded call fails, and a failure that is silently caught reads as "no events", which is how
 * a verification criterion turns into a lie.
 */
export async function getLogsChunked<T>(
  fetchWindow: (from: bigint, to: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock: bigint,
  window = 8000n,
): Promise<{ logs: T[]; windows: number; failures: string[] }> {
  const logs: T[] = [];
  const failures: string[] = [];
  let windows = 0;
  for (let from = fromBlock; from <= toBlock; from += window) {
    const to = from + window - 1n > toBlock ? toBlock : from + window - 1n;
    let attempt = 0;
    for (;;) {
      try {
        logs.push(...(await fetchWindow(from, to)));
        windows++;
        break;
      } catch (error) {
        const message = (error as Error).message ?? String(error);
        if (++attempt >= 4 || !/rate limit|too large|timed out|429|503/i.test(message)) {
          failures.push(`window ${from}-${to}: ${message.slice(0, 160)}`);
          break;
        }
        await sleep(600 * attempt);
      }
    }
    await sleep(120);
  }
  return { logs, windows, failures };
}
