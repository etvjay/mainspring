/**
 * Reads against the protocol service, with one rule: a failed read is an error the caller shows,
 * never an empty shape it treats as success.
 */
import { API_BASE } from "../content/settled";

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  constructor(status: number, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function apiJson<T>(path: string, init?: RequestInit, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE}${path}`, { ...init, signal: controller.signal });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const body = parsed as { error?: string; retryAfterSeconds?: number } | null;
      throw new ApiError(
        response.status,
        body?.error ?? response.statusText,
        typeof body?.retryAfterSeconds === "number" ? body.retryAfterSeconds : null,
      );
    }
    return parsed as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/** `GET /health`, narrowed to what the in-app reads. */
export interface Health {
  ok: boolean;
  chainId: number;
  registry: string;
  juror?: { configured?: boolean; model?: string | null; promptVersion?: string | null } | null;
  demo?: {
    configured?: boolean;
    registry?: string;
    explorer?: string;
    maxReleaseUsdc?: string;
    defaultReleaseUsdc?: string;
    recordedRuns?: number;
    storage?: string;
  } | null;
}
