/**
 * The payer's own registration, sent from their wallet.
 *
 * The service drafts the agreement and builds both calldata blobs; the page only asks the wallet to
 * send them. Nothing here signs with a key the page does not have, and no demo key is used when the
 * visitor picked a live network.
 */
import type { Eip1193Provider } from "./wallet";

export interface Call {
  to: string;
  data: string;
}

/** Ask the wallet to send one prepared call. Returns the transaction hash the wallet reported. */
export async function sendCall(provider: Eip1193Provider, from: string, call: Call): Promise<string> {
  const hash = await provider.request({
    method: "eth_sendTransaction",
    params: [{ from, to: call.to, data: call.data }],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new Error("the wallet did not return a transaction hash");
  }
  return hash;
}

export interface Receipt {
  status: "success" | "reverted";
  blockNumber: number;
}

/** Poll the network's RPC for a receipt. A pending transaction is reported as still pending. */
export async function waitForReceipt(
  rpc: string,
  hash: string,
  timeoutMs = 120_000,
  pollMs = 2_000,
): Promise<Receipt> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
    });
    const body = (await response.json()) as {
      result?: { status?: string; blockNumber?: string } | null;
      error?: { message: string };
    };
    if (body.error) throw new Error(`receipt read failed: ${body.error.message}`);
    if (body.result?.status) {
      return {
        status: body.result.status === "0x1" ? "success" : "reverted",
        blockNumber: body.result.blockNumber ? Number.parseInt(body.result.blockNumber, 16) : 0,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`the transaction ${hash} was not mined within ${Math.round(timeoutMs / 1000)}s`);
}

/**
 * The wallet's USDC balance as the registry sees it (the six-decimal ERC-20). Null when the read
 * fails, which is different from zero and is reported as such.
 */
export async function usdcBalanceOf(rpc: string, usdc: string, owner: string): Promise<bigint | null> {
  const data = `0x70a08231${owner.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
  try {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: usdc, data }, "latest"],
      }),
    });
    const body = (await response.json()) as { result?: string; error?: { message: string } };
    if (!body.result) return null;
    return BigInt(body.result);
  } catch {
    return null;
  }
}

/** 6-decimal base units for display, with no trailing zeros. */
export function formatUsdcUnits(units: bigint): string {
  const whole = units / 1_000_000n;
  const fraction = String(units % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}
