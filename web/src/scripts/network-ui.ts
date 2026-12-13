/**
 * The network choice, in every place a visitor can make it.
 *
 * The buttons write one stored value and reload, so every explorer link, API base and wallet chain on
 * the page is derived from the same answer rather than patched in place. Testnet is the markup
 * default; the script corrects it from storage on load.
 */
import { NETWORKS, isNetworkName } from "../content/networks";
import { selectedNetwork, setNetwork } from "../lib/network-store";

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
    const { arc } = NETWORKS[current];
    for (const tag of document.querySelectorAll<HTMLElement>("[data-chain-tag]")) {
      tag.textContent = `${arc.name} · ${arc.chainId}`;
    }
    for (const footer of document.querySelectorAll<HTMLElement>("[data-network-footer]")) {
      footer.textContent =
        current === "mainnet"
          ? "Mainnet · real USDC, funded by the party's own wallet"
          : "Testnet · practice USDC, no real value";
    }
    for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-explorer-link]")) {
      const rest = link.dataset.explorerPath ?? "";
      link.href = `${arc.explorer}${rest}`;
    }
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
