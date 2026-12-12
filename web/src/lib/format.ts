/** Display helpers shared by the in-app surfaces. Nothing here invents a value; it only shortens one. */

export const shortHex = (value: string, head = 10, tail = 6): string =>
  value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;

export const shortAddress = (value: string): string => shortHex(value, 6, 4);

/** A USDC amount as the API states it: six decimals, trailing zeros trimmed, never rounded up. */
export function money(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return `${value} USDC`;
  const [whole, cents = ""] = amount
    .toFixed(6)
    .replace(/0+$/, "")
    .replace(/\.$/, "")
    .split(".");
  return `${whole}.${cents.padEnd(2, "0")} USDC`;
}

export const bpsPercent = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

export function isoDate(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toISOString().slice(0, 10);
}

export function isoDateTime(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.toISOString().slice(0, 16).replace("T", " ")}Z`;
}

/** A count with its noun, so "1 agreement" never reads "1 agreements". */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;
