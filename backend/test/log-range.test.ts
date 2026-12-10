/**
 * Bounded `eth_getLogs` on Arc.
 *
 * The public RPC refuses a range wider than ~9.3k blocks ("requested range too large"), so a single
 * unbounded read from the registry deployment block began returning 500 on `/evaluate` the moment
 * the chain grew past that cap — on a byte-identical bundle. These tests pin the three properties
 * that keep it working: the history is assembled from windows the endpoint accepts, an agreement is
 * not re-walked on every call, and a refusal is visible in `/health` with its range instead of
 * surfacing as an unhandled 500.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ARC_CHAIN, REACTIVE_EVENT_REGISTRY_ABI, REGISTRY_ADDRESS, type Receipt } from "@mainspring/shared";
import { type Abi, type AbiEvent, type Log, decodeEventLog, encodeAbiParameters, encodeEventTopics } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/api/server.js";
import { ArcClient } from "../src/chain/arc.js";
import { logWindowHealth, readLogWindows } from "../src/chain/log-window.js";
import { type ChainLog, deriveHistory } from "../src/events/envelope-history.js";

const ABI = REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi;
const DEPLOY = 76_575_833;
const AGREEMENT = `0x${"a1".repeat(32)}` as const;
const OTHER = `0x${"a2".repeat(32)}` as const;
const PAYER = "0x00000000000000000000000000000000000000a1" as const;
const PAYEE = "0x00000000000000000000000000000000000000a2" as const;
const VERIFIER = "0x00000000000000000000000000000000000000a3" as const;
const POLICY = `0x${"b2".repeat(32)}` as const;
const EVIDENCE = `0x${"c3".repeat(32)}` as const;
const T0 = 1_796_000_000;

/** A real ABI-encoded registry log, so the decoder under test does the real work. */
function encodeLog(
  eventName: string,
  args: Record<string, unknown>,
  blockNumber: number,
  logIndex: number,
  txHash: `0x${string}`,
): Log {
  const event = (ABI as AbiEvent[]).find((entry) => entry.type === "event" && entry.name === eventName) as AbiEvent;
  const indexed = event.inputs.filter((input) => input.indexed);
  const rest = event.inputs.filter((input) => !input.indexed);
  return {
    address: REGISTRY_ADDRESS,
    blockNumber: BigInt(blockNumber),
    logIndex,
    transactionHash: txHash,
    transactionIndex: 0,
    blockHash: `0x${blockNumber.toString(16).padStart(64, "0")}`,
    removed: false,
    data: encodeAbiParameters(
      rest.map((input) => ({ name: String(input.name), type: input.type })),
      rest.map((input) => args[String(input.name)]),
    ),
    topics: encodeEventTopics({
      abi: ABI,
      eventName,
      args: Object.fromEntries(indexed.map((input) => [String(input.name), args[String(input.name)]])),
    }) as unknown as [] | [`0x${string}`, ...`0x${string}`[]],
  } as Log;
}

/** One agreement's logs, spread well past the RPC's cap, plus another agreement's to prove filtering. */
function chainLogs(): Log[] {
  const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
  const logs: Log[] = [
    encodeLog(
      "AgreementRegistered",
      {
        agreementId: AGREEMENT,
        payer: PAYER,
        payee: PAYEE,
        verifier: VERIFIER,
        policyHash: POLICY,
        policyVersion: 1,
        stageCount: 1,
        termEpochs: 53,
        agreementEnd: BigInt(T0 + 86_400),
        flags: 1,
        totalEscrow: 10_000n,
      },
      DEPLOY + 40,
      0,
      tx(1),
    ),
    // Another agreement's log in the same range: the endpoint returns the topic filter unapplied.
    encodeLog("StageOpened", { agreementId: OTHER, stageId: 0 }, DEPLOY + 5_000, 0, tx(2)),
    encodeLog("StageOpened", { agreementId: AGREEMENT, stageId: 0 }, DEPLOY + 12_000, 0, tx(3)),
    encodeLog(
      "EvidenceSubmitted",
      {
        agreementId: AGREEMENT,
        stageId: 0,
        evidenceHash: EVIDENCE,
        evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
        actionSequence: 1n,
      },
      DEPLOY + 18_500,
      0,
      tx(4),
    ),
  ];
  return logs;
}

const HEAD = BigInt(DEPLOY + 20_000);

/** A fake RPC that behaves like the public endpoint: it refuses any window wider than `maxRange`. */
function fakeRpc(options: { head?: bigint; maxRange?: bigint; alwaysRefuse?: boolean } = {}) {
  const state = { head: options.head ?? HEAD };
  const maxRange = options.maxRange ?? 4_000n;
  const logs = chainLogs();
  const calls: Array<[bigint, bigint]> = [];
  const rpc = {
    calls,
    get head() {
      return state.head;
    },
    set head(value: bigint) {
      state.head = value;
    },
    getBlockNumber: async () => state.head,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: `0x${blockNumber.toString(16).padStart(64, "0")}`,
      timestamp: BigInt(T0 + Number(blockNumber - BigInt(DEPLOY))),
    }),
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      calls.push([fromBlock, toBlock]);
      // `latest` is resolved by viem in production; the client here passes explicit bounds.
      const to = toBlock;
      if (options.alwaysRefuse || to - fromBlock + 1n > maxRange) {
        throw new Error(`requested range too large (${fromBlock}-${to})`);
      }
      return logs.filter((log) => log.blockNumber! >= fromBlock && log.blockNumber! <= to);
    },
  };
  return rpc;
}

/** Wire a fake RPC into an ArcClient the way the process and the tests both do. */
function arcWith(rpc: ReturnType<typeof fakeRpc>): ArcClient {
  const arc = new ArcClient(REGISTRY_ADDRESS);
  const stub = { pub: arc.pub } as unknown as { pub: { getBlockNumber: typeof rpc.getBlockNumber } };
  void stub;
  vi.spyOn(arc.pub, "getBlockNumber").mockImplementation(rpc.getBlockNumber as never);
  vi.spyOn(arc.pub, "getBlock").mockImplementation(rpc.getBlock as never);
  vi.spyOn(arc.pub, "getLogs").mockImplementation(rpc.getLogs as never);
  return arc;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("agreement logs across windows the RPC accepts", () => {
  it("returns the agreement's whole history when the range cap would refuse a single read", async () => {
    const rpc = fakeRpc({ maxRange: 4_000n });
    const logs = await arcWith(rpc).agreementLogs(AGREEMENT);

    expect(logs.map((log) => log.eventName)).toEqual(["AgreementRegistered", "StageOpened", "EvidenceSubmitted"]);
    expect(logs.map((log) => log.blockNumber)).toEqual([DEPLOY + 40, DEPLOY + 12_000, DEPLOY + 18_500]);
    // Another agreement's log in the same range is not folded in.
    expect(logs.some((log) => String(log.args.agreementId) === OTHER)).toBe(false);
    // The read really was windowed, and every accepted window fit the cap.
    expect(rpc.calls.length).toBeGreaterThan(1);
    expect(rpc.calls.some(([from, to]) => to - from + 1n > 4_000n)).toBe(true);
    // Block times are resolved once per block, from the chain.
    expect(logs[0]?.blockTimestamp).toBe(T0 + 40);
  });

  it("derives the same event ids from the chunked read as from the same logs fetched at once", async () => {
    const chunked = await arcWith(fakeRpc({ maxRange: 4_000n })).agreementLogs(AGREEMENT);

    // The same logs decoded straight from the fixture: one response, no windowing.
    const singleShot: ChainLog[] = chainLogs()
      .filter((log) => String(log.topics[1]).toLowerCase() === AGREEMENT)
      .map((log) => {
        const decoded = decodeEventLog({ abi: ABI, data: log.data, topics: log.topics }) as {
          eventName: string;
          args?: unknown;
        };
        return {
          eventName: decoded.eventName,
          args: (decoded.args ?? {}) as Record<string, unknown>,
          blockNumber: Number(log.blockNumber),
          logIndex: Number(log.logIndex),
          txHash: log.transactionHash as `0x${string}`,
          blockTimestamp: T0 + Number(log.blockNumber! - BigInt(DEPLOY)),
          chainId: ARC_CHAIN.id,
        };
      });

    const observedAt = "2026-12-10T12:00:00.000Z";
    const fromChunks = deriveHistory(chunked, { observedAt }).envelopes;
    const fromSingle = deriveHistory(singleShot, { observedAt }).envelopes;
    expect(fromChunks.map((envelope) => envelope.eventId)).toEqual(fromSingle.map((envelope) => envelope.eventId));
    expect(fromChunks.map((envelope) => envelope.eventType)).toEqual(fromSingle.map((envelope) => envelope.eventType));
    expect(fromChunks.length).toBeGreaterThan(0);
  });

  it("does not re-scan from the deployment block on a second read for the same agreement", async () => {
    const rpc = fakeRpc({ maxRange: 4_000n });
    const arc = arcWith(rpc);
    await arc.agreementLogs(AGREEMENT);
    const firstPass = rpc.calls.length;
    expect(firstPass).toBeGreaterThan(1);

    // Same head: the memo answers, so not one `getLogs` is issued.
    rpc.calls.length = 0;
    const second = await arc.agreementLogs(AGREEMENT);
    expect(rpc.calls).toHaveLength(0);
    expect(second.map((log) => log.eventName)).toEqual(["AgreementRegistered", "StageOpened", "EvidenceSubmitted"]);

    // A taller head extends the memo: only the new blocks are read, never the deployment block.
    rpc.head = HEAD + 50n;
    rpc.calls.length = 0;
    await arc.agreementLogs(AGREEMENT);
    expect(rpc.calls).toEqual([[HEAD + 1n, HEAD + 50n]]);
  });

  it("re-reads after a reorg invalidates the memoized tip", async () => {
    const rpc = fakeRpc({ maxRange: 4_000n });
    const arc = arcWith(rpc);
    await arc.agreementLogs(AGREEMENT);

    // The block hash at the memoized tip changes: the chain replaced it, so the memo is dropped.
    vi.spyOn(arc.pub, "getBlock").mockImplementation((async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: `0x${"ff".repeat(32)}`,
      timestamp: BigInt(T0 + Number(blockNumber - BigInt(DEPLOY))),
    })) as never);
    rpc.calls.length = 0;
    const reread = await arc.agreementLogs(AGREEMENT);

    expect(rpc.calls[0]?.[0]).toBe(BigInt(DEPLOY));
    expect(reread.map((log) => log.eventName)).toEqual(["AgreementRegistered", "StageOpened", "EvidenceSubmitted"]);
  });
});

describe("a refused window fails visibly", () => {
  it("reports the refused range in health and raises a typed error, not a bare 500", async () => {
    const rpc = fakeRpc({ alwaysRefuse: true });
    const arc = arcWith(rpc);
    const before = logWindowHealth.snapshot().refusals;

    const failure = await arc.agreementLogs(AGREEMENT).catch((error: Error & { status?: number }) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error & { status?: number }).status).toBe(502);
    expect((failure as Error).message).toMatch(/refused logs \d+-\d+: requested range too large/);

    const health = logWindowHealth.snapshot();
    expect(health.refusals).toBeGreaterThan(before);
    expect(health.lastRefusal).not.toBeNull();
    expect(health.lastRefusal?.from).toBe(DEPLOY);
    expect(health.lastRefusal?.error).toContain("requested range too large");
  });

  it("serves the last refusal on GET /health", async () => {
    const rpc = fakeRpc({ alwaysRefuse: true });
    await arcWith(rpc)
      .agreementLogs(AGREEMENT)
      .catch(() => undefined);

    const handlers = { registry: REGISTRY_ADDRESS } as never;
    const api = createApi(handlers, null, 0);
    const server = api.server.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const body = (await (await fetch(`${base}/health`)).json()) as {
        chainLogs: { refusals: number; lastRefusal: { from: number; to: number; error: string } | null };
      };
      expect(body.chainLogs.refusals).toBeGreaterThan(0);
      expect(body.chainLogs.lastRefusal?.error).toContain("requested range too large");
      expect(body.chainLogs.lastRefusal?.from).toBeGreaterThan(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("readLogWindows", () => {
  it("never widens back past a width the endpoint refused", async () => {
    const widths: number[] = [];
    const read = await readLogWindows({
      getLogs: async (from, to) => {
        widths.push(Number(to - from + 1n));
        if (to - from + 1n > 1_000n) throw new Error("requested range too large");
        return [];
      },
      from: 0n,
      to: 10_000n,
      chunk: 2_000,
      maxChunk: 8_000,
      minChunk: 100,
      paceMs: 0,
    });

    expect(read.caughtUp).toBe(true);
    // One refusal at 2,000 blocks; everything after it stays at or below the learned ceiling.
    expect(widths[0]).toBe(2_000);
    for (const width of widths.slice(1)) expect(width).toBeLessThanOrEqual(1_000);
    expect(logWindowHealth.snapshot().refusals).toBeGreaterThan(0);
  });

  it("retries a rate-limited window with backoff instead of losing it", async () => {
    let throttles = 0;
    const read = await readLogWindows({
      getLogs: async () => {
        if (throttles < 2) {
          throttles++;
          throw new Error('{"code":-32005,"message":"rate limit exceeded"}');
        }
        return [];
      },
      from: 0n,
      to: 100n,
      chunk: 200,
      minChunk: 100,
      backoffMs: 1,
      onThrottle: () => undefined,
    });

    expect(throttles).toBe(2);
    expect(read.caughtUp).toBe(true);
    expect(read.error).toBeUndefined();
  });
});
