/**
 * Shared client-side reads for the in-app surfaces.
 *
 * Two sources, never a guess: the protocol service (`/api/*`) and Arc itself (`eth_getLogs`). If a
 * read fails the caller keeps the committed fixture and says so, because a demo that silently swaps
 * in invented numbers is worse than one that admits it could not reach the chain.
 */
import { apiBaseFor, arcFor, type SettledAgreement } from "../content/settled";
import { selectedNetwork } from "../lib/network-store";

/** keccak256("StageReleased(bytes32,uint32,uint256,uint256,uint16,bytes32)") */
const STAGE_RELEASED_TOPIC = "0x2453897cf4851b9d7d08642bec6e464468507e3eea2ceefc84b8060b8b4d18bf";

/** No service exists for the selected network in this build, which is not an outage. */
export class MissingServiceError extends Error {
  constructor(network: string) {
    super(`no ${network} service is configured`);
    this.name = "MissingServiceError";
  }
}

/** A non-2xx answer, with the status kept so callers can tell an outage from a 404. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export async function jsonFetch<T>(url: string, init?: RequestInit, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const message = (parsed as { error?: string } | null)?.error ?? response.statusText;
      throw new HttpError(response.status, `${response.status} ${message}`);
    }
    return parsed as T;
  } finally {
    window.clearTimeout(timer);
  }
}

interface RpcEnvelope<T> {
  result?: T;
  error?: { code: number; message: string };
}

/** Unwrap the JSON-RPC envelope; a transport-level `error` is a failed read, never an empty one. */
async function rpc<T>(method: string, params: unknown[], timeoutMs = 12000): Promise<T> {
  const payload = await jsonFetch<RpcEnvelope<T>>(
    arcFor(selectedNetwork()).rpc,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
    timeoutMs,
  );
  if (payload.error) throw new Error(`${method}: ${payload.error.message}`);
  return payload.result as T;
}

export interface ApiMilestone {
  id: number;
  state: string;
  evidenceHash: string | null;
  evidenceExpiresAt: number | null;
  openTx?: string | null;
  submitTx?: string | null;
  attestation?: { eventId: string; txHash: string | null; actionSequence: number | null } | null;
}

export interface ApiAgreement {
  agreementId: string;
  title: string;
  client: string;
  contractor: string;
  verifier: string;
  amounts: string[];
  policyHash: string;
  policyVersion: number;
  status: string;
  createdAt: string;
  agreementEnd: number;
  seal?: { packageId: string; policyObjectId: string; commitment: string };
  tx?: { register: string | null; gasUsed: number | null };
  milestones: ApiMilestone[];
}

export interface ApiEvent {
  eventId: string;
  eventType: string;
  eventSequence: number;
  previousEventId: string | null;
  sourceProof: string | null;
  evidenceCommitment: string | null;
  verification?: { ok: boolean; reasons: string[] };
}

export interface ApiEvents {
  agreementId: string;
  count: number;
  verified: boolean;
  events: ApiEvent[];
}

export interface ApiReceipt {
  eventId: string;
  agreementId: string;
  action: number;
  txHash: string;
  blockNumber: number;
  timestamps?: number;
  writeback: {
    blobId: string;
    blobObjectId: string;
    endEpoch: number;
    /** `walrus-mainnet`, `walrus-testnet` or `morse-<network>`: where the receipt's bytes are. */
    storage?: string | null;
    /** The aggregator URL that serves the blob back. */
    readUrl?: string | null;
  } | null;
}

export interface ApiHealth {
  ok: boolean;
  chainId: number;
  registry: string;
  compiler?: { id: string; model: string | null } | null;
  juror?: { configured: boolean; model: string | null } | null;
  subscriber?: {
    errors: number;
    lastError: string | null;
    receipts: number;
    pendingWritebacks: number;
    envelopes: number;
  } | null;
  walrus?: { relay: string | null; writeTimeoutMs: number; writeAttempts: number } | null;
  /** The storage leg: its network, label and aggregator, and the Seal network it stays separate from. */
  storage?: {
    network: string;
    label: string;
    aggregator: string;
    relay: string | null;
    address: string;
    seal: { network: string };
  } | null;
  wallet?: {
    address?: string;
    sui?: { sui: string } | null;
    wal?: { wal: string } | null;
    warnings?: string[];
  } | null;
}

const api = (): string => {
  const base = apiBaseFor(selectedNetwork());
  if (!base) throw new MissingServiceError(selectedNetwork());
  return base;
};

export const getAgreement = (id: string): Promise<ApiAgreement> =>
  jsonFetch<ApiAgreement>(`${api()}/api/agreements/${id}`);

export const getEvents = (id: string): Promise<ApiEvents> =>
  jsonFetch<ApiEvents>(`${api()}/api/agreements/${id}/events`);

export const getReceipt = (eventId: string): Promise<ApiReceipt> =>
  jsonFetch<ApiReceipt>(`${api()}/api/receipts/${eventId}`);

export const getHealth = (): Promise<ApiHealth> => jsonFetch<ApiHealth>(`${api()}/health`);

export interface Settlement {
  released: bigint;
  refunded: bigint;
  releaseBps: number;
  verdictHash: string;
  blockNumber: number;
  txHash: string;
}

type RawLog = { data: string; blockNumber: string; transactionHash: string; topics: string[] };

const word = (data: string, index: number): string => data.slice(2 + index * 64, 2 + (index + 1) * 64);

/** Decode a `StageReleased` log into the split that actually moved. */
function decodeStageReleased(log: RawLog): Settlement {
  return {
    released: BigInt(`0x${word(log.data, 0)}`),
    refunded: BigInt(`0x${word(log.data, 1)}`),
    releaseBps: Number(BigInt(`0x${word(log.data, 2)}`)),
    verdictHash: `0x${word(log.data, 3)}`,
    blockNumber: Number.parseInt(log.blockNumber, 16),
    txHash: log.transactionHash,
  };
}

/**
 * Find the graded settlement for an agreement. Arc's public RPC refuses wide log ranges, so this
 * walks forward in bounded windows from the registration block and stops at the first stage release.
 */
export async function readSettlement(
  agreementId: string,
  fromBlock: number,
  onProgress?: (message: string) => void,
): Promise<Settlement | null> {
  const WINDOW = 1500;
  const MAX_WINDOWS = 8;
  for (let i = 0; i < MAX_WINDOWS; i += 1) {
    const start = fromBlock + i * WINDOW;
    const end = start + WINDOW;
    onProgress?.(`reading logs ${start.toLocaleString("en-US")}–${end.toLocaleString("en-US")}…`);
    let logs: RawLog[] | null = null;
    try {
      logs = await rpc<RawLog[]>("eth_getLogs", [
        {
          address: arcFor(selectedNetwork()).registry,
          topics: [STAGE_RELEASED_TOPIC, agreementId],
          fromBlock: `0x${start.toString(16)}`,
          toBlock: `0x${end.toString(16)}`,
        },
      ]);
    } catch {
      return null;
    }
    if (logs && logs.length > 0) return decodeStageReleased(logs[0] as RawLog);
  }
  return null;
}

export interface Verification {
  state: "live" | "fallback";
  label: string;
  detail: string;
  agreement?: ApiAgreement;
  events?: ApiEvents;
}

const timeOf = (date: Date): string =>
  date.toISOString().slice(11, 19) + "Z";

/**
 * Confirm the committed record against the live service and the chain: the evidence commitment must
 * match, and (when the log scan lands) so must the graded split.
 */
export async function verifyAgreement(agreement: SettledAgreement): Promise<Verification> {
  try {
    const [api, events] = await Promise.all([
      getAgreement(agreement.id),
      getEvents(agreement.id).catch(() => null),
    ]);
    const stage = api.milestones[0];
    const evidenceOk = stage?.evidenceHash?.toLowerCase() === agreement.evidenceHash.toLowerCase();
    const settleOk =
      !stage?.attestation?.txHash ||
      stage.attestation.txHash.toLowerCase() === agreement.settleTx.toLowerCase();

    const settlement = await readSettlement(agreement.id, agreement.registerBlock);
    const splitOk =
      settlement === null
        ? "settlement log not re-read"
        : settlement.releaseBps === agreement.releaseBps &&
            settlement.released === BigInt(agreement.releasedUnits)
          ? `split matches at block ${settlement.blockNumber.toLocaleString("en-US")}`
          : "split differs from the fixture";

    const ok = Boolean(evidenceOk && settleOk) && !splitOk.startsWith("split differs");
    const onChain = settlement !== null;
    if (!ok) {
      return {
        state: "fallback",
        label: "chain differs from this page",
        detail: `Evidence match: ${evidenceOk ? "yes" : "no"}; attestation match: ${settleOk ? "yes" : "no"}; ${splitOk}.`,
        agreement: api,
        events: events ?? undefined,
      };
    }
    return {
      state: "live",
      label: `${onChain ? "verified on chain" : "verified via the registry API"} · ${timeOf(new Date())}`,
      detail: `Evidence commitment and settlement transaction match the registry; ${splitOk}.`,
      agreement: api,
      events: events ?? undefined,
    };
  } catch (error) {
    return {
      state: "fallback",
      label: "live read unavailable · showing committed values",
      detail: `${error instanceof Error ? error.message : String(error)}. The values on this page are the ones verified at build time.`,
    };
  }
}

export function setBadge(el: HTMLElement | null, verification: Verification): void {
  if (!el) return;
  el.textContent = verification.label;
  el.dataset.state = verification.state;
  el.title = verification.detail;
}

/** The block a transaction landed in, so a log scan can start at registration. */
export async function blockOfTx(txHash: string): Promise<number | null> {
  try {
    const receipt = await rpc<{ blockNumber: string } | null>("eth_getTransactionReceipt", [txHash]);
    if (!receipt?.blockNumber) return null;
    return Number.parseInt(receipt.blockNumber, 16);
  } catch {
    return null;
  }
}
