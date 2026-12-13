// @vitest-environment jsdom
/**
 * A deployment value is never written into a page as a literal.
 *
 * Three separate defects have come from the same mistake: the testnet registry address and chain id
 * copied into markup the network switch could not repaint. The wizard payload, the footer, the sidebar
 * and then the juror's "This deployment" card each shipped a stale testnet value to a mainnet reader.
 *
 * So the guard is on the built artefact, not on a component: build the site, load each page that
 * follows the switch, paint it for the other network the way `applyNetwork` does on load, and fail if
 * any element still shows the other network's registry or chain. A second check reads the `.astro`
 * sources, so a new literal is caught even on a page nobody thought to add to the list here.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { applyNetwork } from "../src/scripts/network-ui";
import { HttpError, MissingServiceError } from "../src/scripts/app-record";
import { apiFailure } from "../src/scripts/app-viewer";

/** The site root: vitest runs from `web/`, and `import.meta.url` is an http URL under jsdom. */
const SITE = process.cwd();

const TESTNET = {
  registry: "0x2d5fc950ebf9979e45cda6207af471df22c26089",
  chainId: "5042002",
  explorer: "explorer.testnet.arc.io",
};
const MAINNET = {
  registry: "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7",
  chainId: "5042",
  explorer: "explorer.arc.io",
};

const TESTNET_VERIFIER = "0xd1a521f4fd67d3fc5b1d10a8bcf405e19c9e15bd";
const MAINNET_VERIFIER = "0xfbddec9af547c5630911ebf0b18626a787561a7c";

/** The sentences the footer may carry, in the site's own words. */
const FOOTER = {
  testnet: "Testnet · practice USDC, no real value",
  mainnet: "Mainnet · real USDC, funded by the party's own wallet",
};

/** A footer's statement about the deployment is a value like any other: it must match the network. */
function footers(mine: Document): string[] {
  return [...mine.querySelectorAll<HTMLElement>("[data-network-footer]")].map((node) => node.textContent ?? "");
}

/**
 * Pages whose deployment values must follow the switch. The demo pages are deliberately absent: they
 * play back a run wired to testnet's funded wallets and are asserted separately below. The settings
 * table and the viewer's no-JavaScript record are marked `data-fixed-network`, because they name the
 * other network on purpose.
 */
const FOLLOWS_SWITCH = [
  "",
  "app",
  "app/juror",
  "app/settings",
  "app/create",
  "app/agreements",
  "app/viewer",
  "app/lab",
];

const page = (route: string): string => join(SITE, "dist", route, "index.html");

/** The build once, before any page is read: a stale `dist/` would let this guard pass on old markup. */
beforeAll(() => {
  execFileSync(process.execPath, [join(SITE, "node_modules/astro/astro.js"), "build"], {
    cwd: SITE,
    stdio: "pipe",
    env: { ...process.env, SITE_BASE: "/" },
    timeout: 300_000,
  });
}, 300_000);

/** Load a built page into the test document, without running its scripts. */
function load(route: string, network: "testnet" | "mainnet"): Document {
  const html = readFileSync(page(route), "utf8").replace(/<script\b[\s\S]*?<\/script>/gi, "");
  document.open();
  document.write(html);
  document.close();
  applyNetwork(document, network);
  return document;
}

type Leaf = { html: string };

/** Every element with no children that prints one of the given values, outside the marked comparison. */
function staleLeaves(mine: Document, stale: { registry: string; chainId: string; explorer: string }): Leaf[] {
  const leaves = [...mine.querySelectorAll<HTMLElement>("body *")].filter((node) => node.children.length === 0);
  return leaves
    .filter((node) => !node.closest("[data-fixed-network]"))
    .map((node) => ({
      node,
      shown: `${node.textContent ?? ""} ${node.getAttribute("href") ?? ""} ${node.getAttribute("title") ?? ""}`,
    }))
    .filter(
      ({ shown }) =>
        shown.includes(stale.registry) ||
        shown.includes(stale.explorer) ||
        new RegExp(`\\b${stale.chainId}\\b`).test(shown),
    )
    .map(({ node }) => ({ html: node.outerHTML.replace(/\s+/g, " ").slice(0, 180) }));
}

describe("a page repainted for mainnet", () => {
  for (const route of FOLLOWS_SWITCH) {
    it(`/ ${route || "/"} shows no testnet registry or chain id`, () => {
      const mine = load(route, "mainnet");
      expect(staleLeaves(mine, TESTNET)).toEqual([]);
      const text = mine.body.textContent ?? "";
      expect(text).toContain(MAINNET.registry.slice(0, 10));
      expect(new RegExp(`\\b${MAINNET.chainId}\\b`).test(text)).toBe(true);
      // A sentence about the deployment sits next to the chain id, so it is pinned the same way: on
      // mainnet no footer may still claim there are no mainnet funds at risk.
      expect(text).not.toContain("no mainnet funds at risk");
      expect(footers(mine).length).toBeGreaterThan(0);
      expect([...new Set(footers(mine))]).toEqual([FOOTER.mainnet]);
      // No page may promise that no funds are at risk while it is reading the mainnet service, because
      // anything sent from it moves real USDC from the visitor's own wallet.
      expect(text).not.toContain("no funds at risk");
    });
  }

  it("the juror's deployment card reads the selected network, address and explorer together", () => {
    const mine = load("app/juror", "mainnet");
    const card = mine.querySelector("[data-deployment-card]");
    expect(card, "the juror deployment card is no longer marked data-deployment-card").not.toBeNull();
    expect(card?.querySelector('[data-registry="full"]')?.textContent).toBe(MAINNET.registry);
    expect(card?.querySelector<HTMLAnchorElement>('[data-registry="full"]')?.getAttribute("href")).toBe(
      `https://${MAINNET.explorer}/address/${MAINNET.registry}`,
    );
    expect(card?.querySelector("[data-chain-id-text]")?.textContent).toBe(MAINNET.chainId);
  });
});

describe("a page put back on testnet", () => {
  for (const route of FOLLOWS_SWITCH) {
    it(`/ ${route || "/"} shows no mainnet registry or chain id`, () => {
      const mine = load(route, "testnet");
      expect(staleLeaves(mine, MAINNET)).toEqual([]);
      expect([...new Set(footers(mine))]).toEqual([FOOTER.testnet]);
    });
  }

  it("the juror's deployment card puts the testnet pair back", () => {
    const mine = load("app/juror", "testnet");
    const card = mine.querySelector("[data-deployment-card]");
    expect(card?.querySelector('[data-registry="full"]')?.textContent).toBe(TESTNET.registry);
    expect(card?.querySelector<HTMLAnchorElement>('[data-registry="full"]')?.getAttribute("href")).toBe(
      `https://${TESTNET.explorer}/address/${TESTNET.registry}`,
    );
    expect(card?.querySelector("[data-chain-id-text]")?.textContent).toBe(TESTNET.chainId);
  });
});

describe("the demo, which stays on testnet", () => {
  const main = (route: string, network: "testnet" | "mainnet"): string =>
    load(route, network).querySelector("main")?.textContent ?? "";

  it("names its own chain in both modes instead of claiming the switched one", () => {
    // The shell around the page (top bar, footer) follows the switch; the demo's own copy does not,
    // because the wallets it describes live on testnet.
    for (const network of ["testnet", "mainnet"] as const) {
      expect(main("app/demo", network)).toContain(`chain ${TESTNET.chainId}`);
    }
  });

  it("links the recorded settlement on the explorer that holds it, while the shell follows the switch", () => {
    const mine = load("app/demo/watch", "mainnet");
    const record = mine.querySelector("[data-record]");
    expect(record?.querySelector("a.mono-link")?.getAttribute("href")).toContain(TESTNET.explorer);
    expect(record?.textContent).toContain(TESTNET.chainId);
    // The app chrome is the deployment's, so it reads the network the visitor picked.
    expect(mine.querySelector("[data-network-footer]")?.textContent).toContain("Mainnet");
    expect(mine.querySelector("[data-chain-id-text]")?.textContent).toBe(MAINNET.chainId);
  });
});

describe("the lab's risk note", () => {
  it("warns about real funds on mainnet and about practice money on testnet", () => {
    const mainnet = load("app/lab", "mainnet");
    expect(mainnet.querySelector("[data-lab-risk-tag]")?.textContent?.trim()).toBe("Mainnet · real USDC");
    expect(mainnet.body.textContent).toContain("moves real USDC from your own wallet");
    expect(mainnet.body.textContent).toContain("holds no key");
    expect(mainnet.body.textContent).toContain("Arc service");

    const testnet = load("app/lab", "testnet");
    expect(testnet.querySelector("[data-lab-risk-tag]")?.textContent?.trim()).toBe("Testnet · no funds at risk");
    expect(testnet.body.textContent).toContain("Nothing on this page can move money on its own");
    expect(testnet.body.textContent).toContain("Arc Testnet service");
  });

  it("shapes the sample draft body for the network whose service would accept it", () => {
    // The page says these bodies are the exact shapes the service accepts, so the verifier has to be
    // the key that signs grades on the selected chain: mainnet refuses the testnet one.
    const mainnet = load("app/lab", "mainnet").body.textContent ?? "";
    expect(mainnet).toContain(MAINNET_VERIFIER);
    expect(mainnet.toLowerCase()).not.toContain(TESTNET_VERIFIER);

    const testnet = load("app/lab", "testnet").body.textContent ?? "";
    expect(testnet).toContain(TESTNET_VERIFIER);
    expect(testnet.toLowerCase()).not.toContain(MAINNET_VERIFIER);
  });
});

describe("a lookup the service does not answer", () => {
  it("tells a 404, a build with no service, and a service that is down apart", () => {
    expect(apiFailure(new HttpError(404, "404 Not Found"))).toBe("missing");
    expect(apiFailure(new MissingServiceError("mainnet"))).toBe("unconfigured");
    expect(apiFailure(new HttpError(502, "502 Bad Gateway"))).toBe("unreachable");
    expect(apiFailure(new TypeError("Failed to fetch"))).toBe("unreachable");
    expect(apiFailure(null)).toBeNull();
  });
});

describe("the sources", () => {
  const astroFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return astroFiles(path);
      return path.endsWith(".astro") ? [path] : [];
    });

  it("write no registry address or chain id into markup as a literal", () => {
    const offenders = astroFiles(join(SITE, "src")).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => ({ line, at: `${relative(SITE, file)}:${index + 1}` }))
        .filter(
          ({ line }) =>
            /0x2d5fc950|0x1ec189ca/i.test(line) || /\b5042002\b|\b5042\b/.test(line),
        )
        .map(({ line, at }) => `${at}: ${line.trim()}`),
    );
    // Read the table (`content/networks.ts`) instead: it is the one place a network value is written.
    expect(offenders).toEqual([]);
  });
});
