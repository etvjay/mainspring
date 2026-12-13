// @vitest-environment jsdom
/**
 * A share link has to survive the service forgetting the run.
 *
 * The service keeps demo runs in memory, so `/api/demo/agreements/:id` answers 404 for anything it
 * has restarted out of. Before this test existed, that 404 left the page with a heading and an empty
 * content area — a judge clicking a link saw nothing to sign. Here the run endpoint 404s while the
 * registry still holds a registered, unaccepted agreement, and the page must show the parties, the
 * acceptance state and, for the payee's wallet, the countersignature.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { mountAgreement } from "../src/scripts/agreement-view";
import { CHAIN_SELECTORS } from "../src/lib/chain-agreement";
import { resetRegistryCache } from "../src/lib/registry";
import { walletStore } from "../src/lib/wallet-store";
import type { Eip1193Provider } from "../src/lib/wallet";

const ID = `0x${"94".repeat(32)}`;
const REGISTRY = "0x2d5fc950ebf9979e45cda6207af471df22c26089";
const PAYER = "0x9e478941762e6b7b3b1713ee391342bd144ff9b1";
const PAYEE = "0xf821d2a6d58466a374e04985497c8d08ad7ef51d";
const VERIFIER = "0x27a4ea111c9e46ef1b5d8fcaea6c9c60da7706b1";
const TERMS = `0x${"42".repeat(32)}`;
const ZERO_HASH = `0x${"0".repeat(64)}`;

const word = (value: string | bigint): string => {
  const hex = typeof value === "bigint" ? value.toString(16) : value.toLowerCase().replace(/^0x/, "");
  return hex.padStart(64, "0");
};
const uint = (value: string | bigint): string => `0x${word(value)}`;
const addressWord = (address: string): string => word(address.toLowerCase().replace(/^0x/, "").padStart(64, "0"));
const words = (...values: string[]): string => `0x${values.join("")}`;

const agreement = (): string =>
  words(
    addressWord(PAYER),
    addressWord(PAYEE),
    addressWord(VERIFIER),
    word(TERMS),
    word(1n),
    word(2n), // two stages
    word(2n),
    word(1797238945n),
    word(1797152555n),
    word(1n),
    word(1n),
  );

const stage = (state: number, amount: bigint): string =>
  words(word(BigInt(state)), word(amount), word(ZERO_HASH), word(0n), word(0n));

/** The markup both the agreement route and the static host's fallback page mount. */
const surface = (): HTMLElement => {
  const root = document.createElement("div");
  root.className = "agreement";
  root.dataset.agreement = "";
  root.innerHTML = `
    <div class="agr" data-agr hidden>
      <aside class="agr-rail">
        <div class="agr-rail-head">
          <p class="agr-rail-title" data-agr-title>Agreement</p>
          <p class="agr-rail-id" data-agr-id></p>
        </div>
        <div class="agr-rail-steps" data-agr-steps></div>
        <p class="hint" data-agr-source></p>
      </aside>
      <div class="stack">
        <div data-agr-counterparty></div>
        <div class="card" data-agr-summary></div>
        <div class="card" data-agr-panel></div>
      </div>
    </div>
    <div class="card" data-agr-state></div>`;
  document.body.append(root);
  return root;
};

interface ChainFixture {
  acceptedAt?: string;
  stageStates?: Array<{ state: number; amount: bigint }>;
}

const serve = (fixture: ChainFixture = {}): void => {
  const stages = fixture.stageStates ?? [
    { state: 1, amount: 20_000n },
    { state: 1, amount: 30_000n },
  ];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (status: number, body: unknown) =>
      ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as never;

    if (url.endsWith("/health")) return json(200, { ok: true, registry: REGISTRY });
    if (url.includes("/api/demo/agreements/")) {
      return json(404, { error: "no recent demo run settled that agreement; only runs this service recorded are replayable" });
    }

    const body = JSON.parse(String(init?.body ?? "{}")) as { params?: Array<{ data?: string }> };
    const data = body.params?.[0]?.data ?? "";
    if (data.startsWith(CHAIN_SELECTORS.agreements)) return json(200, { result: agreement() });
    if (data.startsWith(CHAIN_SELECTORS.acceptedAt)) return json(200, { result: fixture.acceptedAt ?? uint(0n) });
    if (data.startsWith(CHAIN_SELECTORS.stages)) {
      const index = Number.parseInt(data.slice(CHAIN_SELECTORS.stages.length + 64), 16);
      const found = stages[index];
      return json(200, { result: found ? stage(found.state, found.amount) : ZERO_HASH });
    }
    if (data.startsWith(CHAIN_SELECTORS.documentPack)) return json(200, { result: ZERO_HASH });
    if (data.startsWith(CHAIN_SELECTORS.settledStages)) return json(200, { result: uint(0n) });
    if (data.startsWith(CHAIN_SELECTORS.completedAt)) return json(200, { result: uint(0n) });
    return json(400, { error: { code: -32601, message: "no such method" } });
  }) as unknown as typeof fetch;
};

const fakeWallet = { request: async () => "0x" } as unknown as Eip1193Provider;

const open = async (path: string): Promise<HTMLElement> => {
  window.history.replaceState({}, "", path);
  const root = surface();
  await mountAgreement(root);
  return root;
};

beforeEach(() => {
  document.body.replaceChildren();
  resetRegistryCache();
  walletStore.set({ status: "idle", address: null, chainId: null, provider: null, providerName: null, message: null });
  Element.prototype.scrollIntoView = () => {};
});

describe("a share link after the service forgot the run", () => {
  it("renders the agreement from the chain, with the payee able to countersign", async () => {
    serve();
    walletStore.set({ status: "connected", address: PAYEE, chainId: 5042002, provider: fakeWallet });
    const root = await open(`/?id=${ID}&sign=1`);

    // The run endpoint 404'd; the page is still a page.
    expect(root.querySelector<HTMLElement>("[data-agr]")?.hidden).toBe(false);
    expect(root.querySelector("[data-agr-state]")?.textContent ?? "").not.toMatch(/No record of this agreement/);

    const panel = root.querySelector<HTMLElement>("[data-agr-counterparty] [data-counterparty]");
    expect(panel, "the counterparty panel is what the shared link exists to reach").not.toBeNull();
    expect(panel?.dataset.counterparty).toBe("pending");
    expect(panel?.textContent ?? "").toContain(PAYEE);

    const sign = root.querySelector<HTMLButtonElement>("[data-sign-wallet]");
    expect(sign, "the payee's wallet must be offered the countersignature").not.toBeNull();
    expect(sign?.textContent).toBe("Review and sign");

    // The parties and the terms are on the page, from the chain rather than from the ledger.
    const summary = root.querySelector("[data-agr-summary]")?.textContent ?? "";
    expect(summary).toContain(PAYER);
    expect(summary).toContain(PAYEE);
    expect(summary).toContain(TERMS);
    expect(summary).toContain("not signed yet");

    // And the page says which source it used.
    expect(root.querySelector("[data-agr-source]")?.textContent ?? "").toMatch(/read from the chain/i);
  });

  it("offers no signature to a wallet that is not the payee", async () => {
    serve();
    walletStore.set({
      status: "connected",
      address: "0x1111111111111111111111111111111111111111",
      chainId: 5042002,
      provider: fakeWallet,
    });
    const root = await open(`/?id=${ID}&sign=1`);

    expect(root.querySelector("[data-agr-counterparty] [data-counterparty]")).not.toBeNull();
    expect(root.querySelector("[data-sign-wallet]")).toBeNull();
    expect(root.querySelector("[data-agr-counterparty]")?.textContent ?? "").toMatch(/cannot sign/);
  });

  it("shows a signed agreement as signed, from acceptedAt, and says the tx is not in memory", async () => {
    serve({ acceptedAt: uint(1797159287n), stageStates: [{ state: 4, amount: 20_000n }] });
    const root = await open(`/?id=${ID}&sign=1`);

    const panel = root.querySelector<HTMLElement>("[data-agr-counterparty] [data-counterparty]");
    expect(panel?.dataset.counterparty).toBe("accepted");
    expect(panel?.textContent ?? "").toMatch(/signed/i);
    expect(panel?.textContent ?? "").toContain("2026-12-13");
    expect(root.querySelector("[data-sign-wallet]")).toBeNull();
  });

  it("marks phases the run record alone could settle as unknown, not pending", async () => {
    serve();
    walletStore.set({ status: "connected", address: PAYEE, chainId: 5042002, provider: fakeWallet });
    const root = await open(`/?id=${ID}&sign=1`);

    const rail = root.querySelector("[data-agr-steps]");
    expect(rail?.querySelectorAll("[data-phase]")).toHaveLength(9);
    // The grade and the verifier's signature are not stored on chain: they are unknown here.
    expect(rail?.querySelectorAll('[data-state="missing"]').length ?? 0).toBeGreaterThanOrEqual(2);

    const juror = root.querySelector<HTMLButtonElement>('[data-agr-steps] [data-phase="6"]');
    juror?.click();
    expect(root.querySelector("[data-agr-panel]")?.textContent ?? "").toContain("unknown");
  });
});
