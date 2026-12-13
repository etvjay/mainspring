import { afterEach, describe, expect, it, vi } from "vitest";
import { REGISTRY_FALLBACK } from "../src/content/settled";
import { readRegistry, resetRegistryCache, shortRegistry } from "../src/lib/registry";

const LIVE = "0x2d5fc950ebf9979e45cda6207af471df22c26089";

afterEach(() => {
  resetRegistryCache();
  vi.unstubAllGlobals();
});

const respond = (body: unknown, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })),
  );

describe("the registry the site advertises", () => {
  it("reads the address the service reports, not a compiled constant", async () => {
    respond({ ok: true, registry: LIVE, demo: { registry: "0x00000000000000000000000000000000000000aa" } });
    const read = await readRegistry();
    expect(read).toEqual({ address: LIVE, source: "api", error: null });
  });

  it("prefers the service's own registry over the demo runner's", async () => {
    // The demo runner stays on testnet when the service answers on mainnet, so its registry is the
    // wrong chain for the page the visitor is looking at.
    respond({ registry: LIVE, demo: { registry: "0x00000000000000000000000000000000000000bb" } });
    expect((await readRegistry()).address).toBe(LIVE);
  });

  it("uses the demo registry only when the service reports no registry of its own", async () => {
    respond({ ok: true, demo: { registry: LIVE } });
    expect((await readRegistry()).address).toBe(LIVE);
  });

  it("falls back, and says why, when the service fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const read = await readRegistry();
    expect(read.address).toBe(REGISTRY_FALLBACK);
    expect(read.source).toBe("fallback");
    expect(read.error).toContain("network down");
  });

  it("falls back when the service answers without a registry", async () => {
    respond({ ok: true });
    const read = await readRegistry();
    expect(read.address).toBe(REGISTRY_FALLBACK);
    expect(read.error).toContain("did not report a registry");
  });

  it("falls back on a non-200 rather than showing a stale address as live", async () => {
    respond({ error: "bad gateway" }, 502);
    const read = await readRegistry();
    expect(read.source).toBe("fallback");
    expect(read.error).toContain("502");
  });

  it("asks the service once per page load", async () => {
    const spy = vi.fn(
      async () =>
        new Response(JSON.stringify({ registry: LIVE }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", spy);
    await readRegistry();
    await readRegistry();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("shortens an address the way the shell shows it", () => {
    expect(shortRegistry(LIVE)).toBe("0x2d5fc950…6089");
    expect(shortRegistry("0x1234")).toBe("0x1234");
  });
});
