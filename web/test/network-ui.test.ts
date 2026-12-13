// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyNetwork } from "../src/scripts/network-ui";

const TESTNET_REGISTRY = "0x2d5fc950ebf9979e45cda6207af471df22c26089";
const MAINNET_REGISTRY = "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7";

function page() {
  document.body.innerHTML = `
    <span data-chain-tag>Arc Testnet · 5042002</span>
    <span>chain <span data-chain-id-text>5042002</span></span>
    <span data-network-footer>Testnet · practice USDC, no real value</span>
    <a data-registry="short" href="https://explorer.testnet.arc.io/address/${TESTNET_REGISTRY}">0x2d5fc950…6089</a>
    <a data-registry="full" href="https://explorer.testnet.arc.io/address/${TESTNET_REGISTRY}">${TESTNET_REGISTRY}</a>
  `;
}

describe("the values that follow the network switch", () => {
  it("repaints the chain id, the footer and both registry pairs from the network table", () => {
    page();
    applyNetwork(document, "mainnet");
    expect(document.querySelector("[data-chain-tag]")?.textContent).toBe("Arc · 5042");
    expect(document.querySelector("[data-chain-id-text]")?.textContent).toBe("5042");
    expect(document.querySelector("[data-network-footer]")?.textContent).toBe(
      "Mainnet · real USDC, funded by the party's own wallet",
    );
    const short = document.querySelector<HTMLAnchorElement>('[data-registry="short"]');
    expect(short?.textContent).toBe("0x1ec189ca…b7b7");
    expect(short?.href).toBe(`https://explorer.arc.io/address/${MAINNET_REGISTRY}`);
    const full = document.querySelector<HTMLAnchorElement>('[data-registry="full"]');
    expect(full?.textContent).toBe(MAINNET_REGISTRY);
    expect(full?.href).toBe(`https://explorer.arc.io/address/${MAINNET_REGISTRY}`);
  });

  it("puts testnet back, address and explorer together", () => {
    page();
    applyNetwork(document, "testnet");
    const short = document.querySelector<HTMLAnchorElement>('[data-registry="short"]');
    expect(short?.textContent).toBe("0x2d5fc950…6089");
    expect(short?.href).toBe(`https://explorer.testnet.arc.io/address/${TESTNET_REGISTRY}`);
    expect(document.querySelector("[data-network-footer]")?.textContent).toBe(
      "Testnet · practice USDC, no real value",
    );
  });
});
