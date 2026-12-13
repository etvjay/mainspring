/**
 * The chain read that lets a share link outlive the service's memory.
 *
 * The agreement view used to depend entirely on the service's in-memory run ledger, so a link was
 * good for minutes. These tests hold the two properties the fix rests on: the getters this page
 * speaks are the contract's (so a rename breaks a test rather than an agreement), and a registry that
 * answers some of them but reverts another leaves that field unknown instead of guessing "not signed".
 */
import { toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import {
  CHAIN_SELECTORS,
  readChainAgreement,
  acceptanceOnChain,
  chainEscrowUnits,
  type ChainReadArgs,
} from "../src/lib/chain-agreement";

const ID = `0x${"ab".repeat(32)}`;
const REGISTRY = "0x2d5fc950ebf9979e45cda6207af471df22c26089";
const PAYER = "0x9e478941762e6b7b3b1713ee391342bd144ff9b1";
const PAYEE = "0xf821d2a6d58466a374e04985497c8d08ad7ef51d";
const VERIFIER = "0x27a4ea111c9e46ef1b5d8fcaea6c9c60da7706b1";
const TERMS = `0x${"42".repeat(32)}`;
const ZERO_HASH = `0x${"0".repeat(64)}`;

const args: ChainReadArgs = {
  agreementId: ID,
  registry: REGISTRY,
  rpc: "https://rpc.example.test",
  chainId: 5042002,
  explorer: "https://explorer.example.test",
};

const word = (value: string | bigint): string => {
  const hex = typeof value === "bigint" ? value.toString(16) : value.toLowerCase().replace(/^0x/, "");
  return hex.padStart(64, "0");
};

const addressWord = (address: string): string => word(address.toLowerCase().replace(/^0x/, "").padStart(64, "0"));

const words = (...values: string[]): string => `0x${values.join("")}`;

/** A single uint as the RPC returns it: `0x` and one padded word. */
const uint = (value: string | bigint): string => `0x${word(value)}`;

/** The agreement tuple, in the order the contract stores it. */
const agreementResult = (overrides: { stageCount?: number } = {}): string =>
  words(
    addressWord(PAYER),
    addressWord(PAYEE),
    addressWord(VERIFIER),
    word(TERMS),
    word(1n), // policyVersion
    word(BigInt(overrides.stageCount ?? 2)), // stageCount
    word(2n), // termEpochs
    word(1797238945n), // agreementEnd
    word(1797152555n), // createdAt
    word(1n), // flags
    word(1n), // active
  );

const stageResult = (state: number, amount: bigint): string =>
  words(word(BigInt(state)), word(amount), word(ZERO_HASH), word(0n), word(0n));

interface Stub {
  agreements?: string;
  acceptedAt?: string | { error: string };
  stages?: Array<string | { error: string }>;
  documentPack?: string | { error: string };
  settledStages?: string;
  completedAt?: string;
}

/** Answer `eth_call` by selector, the way the registry would. */
function stubRpc(stub: Stub): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { params?: Array<{ data?: string }> };
    const data = body.params?.[0]?.data ?? "";
    const answer = (value: string | { error: string } | undefined, index: number | null = null) => {
      const picked = index === null ? value : Array.isArray(stub.stages) ? stub.stages[index] : undefined;
      if (picked === undefined) return { ok: true, status: 200, json: async () => ({ result: ZERO_HASH }) };
      if (typeof picked !== "string") {
        return { ok: true, status: 200, json: async () => ({ error: { code: 3, message: picked.error } }) };
      }
      return { ok: true, status: 200, json: async () => ({ result: picked }) };
    };
    if (data.startsWith(CHAIN_SELECTORS.agreements)) return answer(stub.agreements ?? agreementResult()) as never;
    if (data.startsWith(CHAIN_SELECTORS.acceptedAt)) return answer(stub.acceptedAt ?? uint(0n)) as never;
    if (data.startsWith(CHAIN_SELECTORS.stages)) {
      const index = Number.parseInt(data.slice(CHAIN_SELECTORS.stages.length + 64), 16);
      return answer(undefined, index) as never;
    }
    if (data.startsWith(CHAIN_SELECTORS.documentPack)) return answer(stub.documentPack ?? ZERO_HASH) as never;
    if (data.startsWith(CHAIN_SELECTORS.settledStages)) return answer(stub.settledStages ?? uint(0n)) as never;
    if (data.startsWith(CHAIN_SELECTORS.completedAt)) return answer(stub.completedAt ?? uint(0n)) as never;
    return { ok: false, status: 400, json: async () => ({ error: { code: -32601, message: "no such method" } }) } as never;
  }) as unknown as typeof fetch;
}

const withStub = async <T>(stub: Stub, run: () => Promise<T>): Promise<T> => {
  const original = globalThis.fetch;
  globalThis.fetch = stubRpc(stub);
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
};

describe("the registry getters this page calls", () => {
  it("are the contract's own selectors", () => {
    expect(CHAIN_SELECTORS.agreements).toBe(toFunctionSelector("agreements(bytes32)"));
    expect(CHAIN_SELECTORS.acceptedAt).toBe(toFunctionSelector("acceptedAt(bytes32)"));
    expect(CHAIN_SELECTORS.stages).toBe(toFunctionSelector("stages(bytes32,uint32)"));
    expect(CHAIN_SELECTORS.settledStages).toBe(toFunctionSelector("settledStages(bytes32)"));
    expect(CHAIN_SELECTORS.completedAt).toBe(toFunctionSelector("completedAt(bytes32)"));
    expect(CHAIN_SELECTORS.documentPack).toBe(toFunctionSelector("documentPack(bytes32)"));
  });
});

describe("reading one agreement from the chain", () => {
  it("decodes the parties, the terms hash, the escrow and the deadline", async () => {
    const read = await withStub(
      {
        stages: [stageResult(1, 20_000n), stageResult(1, 30_000n)],
      },
      () => readChainAgreement(args),
    );

    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const agreement = read.agreement;
    expect(agreement.payer).toBe(PAYER);
    expect(agreement.payee).toBe(PAYEE);
    expect(agreement.verifier).toBe(VERIFIER);
    expect(agreement.policyHash).toBe(TERMS);
    expect(agreement.policyVersion).toBe(1);
    expect(agreement.stageCount).toBe(2);
    expect(agreement.agreementEnd).toBe(1797238945);
    expect(agreement.createdAt).toBe(1797152555);
    expect(agreement.stages.map((stage) => stage.state)).toEqual(["locked", "locked"]);
    expect(chainEscrowUnits(agreement)).toBe(50_000n);
    expect(acceptanceOnChain(agreement)).toBe(false);
  });

  it("says a registered agreement is signed only when acceptedAt is set", async () => {
    const read = await withStub(
      { acceptedAt: uint(1797159287n), stages: [stageResult(4, 20_000n)] },
      () => readChainAgreement(args),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.agreement.acceptedAt).toBe(1797159287);
    expect(acceptanceOnChain(read.agreement)).toBe(true);
  });

  it("leaves the acceptance unknown, with its reason, when this registry reverts acceptedAt", async () => {
    const read = await withStub(
      { acceptedAt: { error: "execution reverted" }, stages: [stageResult(1, 20_000n)] },
      () => readChainAgreement(args),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.agreement.acceptedAt).toBeNull();
    expect(read.agreement.acceptedAtUnknownReason).toContain("execution reverted");
    // The panel must not read a revert as "not signed": null is its own answer.
    expect(acceptanceOnChain(read.agreement)).toBeNull();
  });

  it("refuses an id the registry does not hold, rather than describing an empty agreement", async () => {
    const empty = words(...Array.from({ length: 11 }, () => word(0n)));
    const read = await withStub({ agreements: empty }, () => readChainAgreement(args));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.reason).toContain("no agreement with this id");
  });
});
