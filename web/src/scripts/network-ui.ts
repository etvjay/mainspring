/**
 * The network choice, in every place a visitor can make it.
 *
 * The buttons write one stored value and reload, so every explorer link, API base and wallet chain on
 * the page is derived from the same answer rather than patched in place. Testnet is the markup
 * default; the script corrects it from storage on load.
 */
import { NETWORKS, isNetworkName } from "../content/networks";
import { selectedNetwork, setNetwork } from "../lib/network-store";
import { shortRegistry } from "../lib/registry";

/**
 * Repaint every value on the page that depends on the selected network.
 *
 * The registry is a pair — the address and the explorer that hosts it — so both are written together
 * from the same table. Markup carries the testnet deployment so the page is right with scripting off;
 * this makes it right for the network the visitor picked.
 */
export function applyNetwork(root: ParentNode, current: "testnet" | "mainnet"): void {
  const { arc, registry } = NETWORKS[current];
  for (const tag of root.querySelectorAll<HTMLElement>("[data-chain-tag]")) {
    tag.textContent = `${arc.name} · ${arc.chainId}`;
  }
  for (const id of root.querySelectorAll<HTMLElement>("[data-chain-id-text]")) {
    id.textContent = String(arc.chainId);
  }
  for (const footer of root.querySelectorAll<HTMLElement>("[data-network-footer]")) {
    footer.textContent =
      current === "mainnet"
        ? "Mainnet · real USDC, funded by the party's own wallet"
        : "Testnet · practice USDC, no real value";
  }
  for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-explorer-link]")) {
    const rest = link.dataset.explorerPath ?? "";
    link.href = `${arc.explorer}${rest}`;
  }
  for (const node of root.querySelectorAll<HTMLElement>("[data-chain-name]")) {
    node.textContent = arc.name;
  }
  // Copy that is only true for one network carries both variants in markup; the switch picks one.
  for (const node of root.querySelectorAll<HTMLElement>("[data-network-swap]")) {
    const text = current === "mainnet" ? node.dataset.mainnetText : node.dataset.testnetText;
    if (text) node.textContent = text;
  }
  for (const node of root.querySelectorAll<HTMLElement>("[data-registry]")) {
    const full = node.dataset.registry === "full";
    node.textContent = full ? registry.address : shortRegistry(registry.address, 10, 4);
    node.title = `${registry.address} on ${arc.name}`;
    if (node instanceof HTMLAnchorElement) node.href = `${arc.explorer}/address/${registry.address}`;
  }
}

export function mountNetworkSwitch(root: HTMLElement): void {
  const options = root.querySelectorAll<HTMLButtonElement>("[data-network-option]");
  const caption = root.querySelector<HTMLElement>("[data-network-caption]");

  const paint = () => {
    const current = selectedNetwork();
    for (const button of options) {
      const active = button.dataset.networkOption === current;
      button.setAttribute("aria-pressed", String(active));
      button.dataset.active = String(active);
    }
    if (caption) {
      caption.textContent =
        current === "mainnet"
          ? "Mainnet. Real USDC on Arc, funded by your own wallet. Storage costs real SUI and WAL."
          : "Testnet. Practice USDC with no real value. Nothing you spend here is money.";
    }
    applyNetwork(document, current);
  };

  for (const button of options) {
    button.addEventListener("click", () => {
      const value = button.dataset.networkOption;
      if (!isNetworkName(value) || value === selectedNetwork()) return;
      setNetwork(value);
      // A full reload is the honest switch: every link and every client is rebuilt from the new value.
      window.location.reload();
    });
  }

  paint();
  // A second switch on the same page (site header plus a page panel) stays in step.
  window.addEventListener("storage", paint);
}

/** The display name for a network, so copy never hardcodes one. */
export const networkLabel = (name: "testnet" | "mainnet"): string => NETWORKS[name].arc.name;
