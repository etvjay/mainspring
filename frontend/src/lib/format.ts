import { WALRUS } from "@/config";

const usdcFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function usdc(value: string | number, opts: { symbol?: boolean; compact?: boolean } = {}) {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "—";
  const body =
    opts.compact && n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(2)}M`
      : opts.compact && n >= 10_000
        ? `${(n / 1_000).toFixed(1)}k`
        : usdcFormatter.format(n);
  return opts.symbol === false ? body : `${body} USDC`;
}

export function shortAddress(address?: string | null, size = 4) {
  if (!address) return "—";
  return `${address.slice(0, 2 + size)}…${address.slice(-size)}`;
}

export function shortHash(hash?: string | null, size = 6) {
  if (!hash) return "—";
  return `${hash.slice(0, 2 + size)}…${hash.slice(-4)}`;
}

export function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(
    new Date(iso),
  );
}

export function toMillis(value: string | number | undefined): number {
  if (value === undefined || value === null || value === "") return NaN;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (/^\d+$/.test(value)) return Number(value) < 1e12 ? Number(value) * 1000 : Number(value);
  return new Date(value).getTime();
}

export function relativeTime(iso: string | number, now = Date.now()) {
  const at = toMillis(iso);
  if (!Number.isFinite(at)) return "recently";
  const diff = at - now;
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
    ["second", 1_000],
  ];
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === "second") {
      return rtf.format(Math.round(diff / ms), unit);
    }
  }
  return "now";
}

export function countdown(ms: number) {
  if (ms <= 0) return { text: "expired", days: 0, hours: 0, minutes: 0, seconds: 0 };
  const seconds = Math.floor(ms / 1000);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const secs = seconds % 60;
  const text =
    days > 0
      ? `${days}d ${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m`
      : hours > 0
        ? `${hours}h ${String(minutes).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`
        : `${minutes}m ${String(secs).padStart(2, "0")}s`;
  return { text, days, hours, minutes, seconds: secs };
}

export function epochExpiry(epoch: number, currentEpoch: number) {
  const remaining = Math.max(0, epoch - currentEpoch);
  return {
    remainingEpochs: remaining,
    expiresAt: new Date(Date.now() + remaining * WALRUS.epochSeconds * 1000),
  };
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function percent(value: number) {
  return `${Math.round(value)}%`;
}
