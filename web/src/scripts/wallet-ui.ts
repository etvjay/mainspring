/**
 * The top bar's wallet control.
 *
 * It reports what it can see and refuses to pretend: no wallet means the panel says no wallet was
 * found and points at the watch demo, a wallet on another chain offers one switch, and a rejection is
 * worded as a rejection.
 */
import { arcFor } from "../content/settled";
import { NETWORKS } from "../content/networks";
import { selectedNetwork } from "../lib/network-store";
import {
  type Eip1193Provider,
  type ProviderInfo,
  connectProvider,
  discoverProviders,
  isArc,
  isUserRejection,
  readAccounts,
  readChainId,
  shortAddress,
  switchToArc,
} from "../lib/wallet";
import { type WalletSnapshot, walletStore } from "../lib/wallet-store";

const REMEMBERED = "mainspring.wallet.uuid";

const providerStore = {
  read(): string | null {
    try {
      return window.localStorage.getItem(REMEMBERED);
    } catch {
      return null;
    }
  },
  write(uuid: string | null): void {
    try {
      if (uuid) window.localStorage.setItem(REMEMBERED, uuid);
      else window.localStorage.removeItem(REMEMBERED);
    } catch {
      // storage is a convenience here, never a requirement
    }
  },
};

export const chainName = (chainId: number | null): string => {
  if (chainId === null) return "unknown chain";
  if (isArc(chainId)) return NETWORKS[selectedNetwork()].arc.name;
  return `chain ${chainId}`;
};

export async function mountWallet(root: HTMLElement): Promise<void> {
  const openButton = root.querySelector<HTMLButtonElement>("[data-wallet-open]");
  const label = root.querySelector<HTMLElement>("[data-wallet-label]");
  const dot = root.querySelector<HTMLElement>("[data-wallet-dot]");
  const panel = root.querySelector<HTMLElement>("[data-wallet-panel]");
  const title = root.querySelector<HTMLElement>("[data-wallet-title]");
  const body = root.querySelector<HTMLElement>("[data-wallet-body]");
  const providersBox = root.querySelector<HTMLElement>("[data-wallet-providers]");
  const actions = root.querySelector<HTMLElement>("[data-wallet-actions]");
  const switchButton = root.querySelector<HTMLButtonElement>("[data-wallet-switch]");
  const forgetButton = root.querySelector<HTMLButtonElement>("[data-wallet-forget]");
  const status = root.querySelector<HTMLElement>("[data-wallet-status]");
  if (!openButton || !panel || !label || !body) return;

  let providers: ProviderInfo[] = [];
  let listening: Eip1193Provider | null = null;

  const say = (message: string) => {
    if (status) status.textContent = message;
  };

  const closePanel = () => {
    panel.hidden = true;
    openButton.setAttribute("aria-expanded", "false");
  };
  const openPanel = () => {
    panel.hidden = false;
    openButton.setAttribute("aria-expanded", "true");
    say("");
  };

  const networkName = () => NETWORKS[selectedNetwork()].arc.name;
  const explorer = () => arcFor(selectedNetwork()).explorer;
  const relabelSwitch = () => {
    if (switchButton) switchButton.textContent = `Switch to ${networkName()}`;
  };
  relabelSwitch();

  const render = (state: WalletSnapshot) => {
    const connected = state.status === "connected" && Boolean(state.address);
    if (connected) {
      label.textContent = shortAddress(state.address as string);
      openButton.dataset.state = isArc(state.chainId) ? "connected" : "wrong-chain";
      if (dot) dot.dataset.state = isArc(state.chainId) ? "ok" : "warn";
    } else if (state.status === "connecting") {
      label.textContent = "Connecting…";
      openButton.dataset.state = "connecting";
      if (dot) dot.dataset.state = "idle";
    } else {
      label.textContent = "Connect wallet";
      openButton.dataset.state = state.status === "unavailable" ? "unavailable" : "idle";
      if (dot) dot.dataset.state = state.status === "unavailable" ? "off" : "idle";
    }

    if (!panel.hidden) renderPanel(state);
  };

  const renderPanel = (state: WalletSnapshot) => {
    if (title) title.textContent = state.status === "connected" ? "Wallet" : "Connect a wallet";
    if (providersBox) {
      providersBox.hidden = providers.length < 2 || state.status === "connected";
      providersBox.replaceChildren(
        ...providers.map((info) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "wallet-provider";
          if (info.icon) {
            const image = document.createElement("img");
            image.src = info.icon;
            image.alt = "";
            image.width = 18;
            image.height = 18;
            button.append(image);
          }
          button.append(document.createTextNode(info.name));
          button.addEventListener("click", () => void attemptConnect(info));
          return button;
        }),
      );
    }

    if (state.status === "connected" && state.address) {
      const rows: Array<[string, string, string | null]> = [
        ["Address", state.address, `${explorer()}/address/${state.address}`],
        ["Chain", `${chainName(state.chainId)} · ${state.chainId ?? "?"}`, null],
        ["Wallet", state.providerName ?? "browser wallet", null],
      ];
      const list = document.createElement("dl");
      list.className = "wallet-rows";
      for (const [key, value, href] of rows) {
        const dt = document.createElement("dt");
        dt.textContent = key;
        const dd = document.createElement("dd");
        if (href) {
          const link = document.createElement("a");
          link.href = href;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.className = "mono";
          link.textContent = value;
          dd.append(link);
        } else {
          dd.textContent = value;
        }
        list.append(dt, dd);
      }
      const note = document.createElement("p");
      note.className = "wallet-note";
      note.textContent = isArc(state.chainId)
        ? selectedNetwork() === "mainnet"
          ? "Connected on Arc mainnet. Transactions you send carry real USDC and go straight to the registry."
          : "Connected on Arc testnet. Transactions you send go straight to the registry; the USDC has no real value."
        : `This wallet is on another chain. Switch it to ${networkName()} to send anything.`;
      body.replaceChildren(list, note);
      if (actions) actions.hidden = false;
      if (switchButton) switchButton.hidden = isArc(state.chainId);
      if (forgetButton) forgetButton.hidden = false;
      return;
    }

    if (state.status === "connecting") {
      body.replaceChildren(text("Waiting for the wallet to answer."));
      return;
    }

    if (state.status === "unavailable" || providers.length === 0) {
      const message = document.createElement("p");
      message.className = "wallet-note";
      message.textContent =
        "No browser wallet answered. Install an EIP-1193 wallet such as MetaMask or Rabby, or watch the recorded demo, which needs no wallet.";
      const again = document.createElement("button");
      again.type = "button";
      again.className = "btn btn--quiet";
      again.textContent = "Look again";
      again.addEventListener("click", () => void discoverAndRender(true));
      body.replaceChildren(message, again);
      if (actions) actions.hidden = true;
      return;
    }

    const message = document.createElement("p");
    message.className = "wallet-note";
    message.textContent =
      providers.length === 1
        ? "One wallet is available. Connecting asks it for your address and nothing else."
        : "Choose the wallet you want to connect.";
    body.replaceChildren(message);
    if (actions) actions.hidden = true;
    if (providers.length === 1 && providers[0]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn--solid";
      button.textContent = `Connect ${providers[0].name}`;
      button.addEventListener("click", () => void attemptConnect(providers[0] as ProviderInfo));
      body.append(button);
    }
  };

  const text = (value: string): HTMLElement => {
    const p = document.createElement("p");
    p.className = "wallet-note";
    p.textContent = value;
    return p;
  };

  const watch = (provider: Eip1193Provider, name: string) => {
    if (listening === provider) return;
    listening = provider;
    provider.on?.("accountsChanged", (accounts) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      const address = list[0] ?? null;
      if (!address) {
        walletStore.set({ status: "idle", address: null, chainId: null, provider: null, providerName: null });
        providerStore.write(null);
        return;
      }
      walletStore.set({ status: "connected", address, providerName: name });
    });
    provider.on?.("chainChanged", (chain) => {
      const chainId = Number(chain);
      if (Number.isFinite(chainId)) walletStore.set({ chainId });
    });
  };

  const attemptConnect = async (info: ProviderInfo) => {
    closePanel();
    walletStore.set({ status: "connecting", providerName: info.name, provider: info.provider, message: null });
    try {
      const result = await connectProvider(info.provider);
      watch(info.provider, info.name);
      providerStore.write(info.uuid);
      walletStore.set({ status: "connected", address: result.address, chainId: result.chainId, providerName: info.name });
    } catch (error) {
      const rejected = isUserRejection(error);
      walletStore.set({
        status: rejected ? "idle" : "error",
        address: null,
        provider: null,
        message: rejected
          ? "The wallet request was closed. Nothing was connected."
          : error instanceof Error
            ? error.message
            : String(error),
      });
      say(walletStore.get().message ?? "");
      openPanel();
    }
  };

  const discoverAndRender = async (announce = false) => {
    providers = await discoverProviders(window as Window & { ethereum?: Eip1193Provider });
    if (providers.length === 0) {
      walletStore.set({ status: "unavailable", message: "No browser wallet found." });
    } else if (walletStore.get().status === "unavailable") {
      walletStore.set({ status: "idle" });
    }
    if (announce) render(walletStore.get());
  };

  /** A remembered wallet is re-read silently: `eth_accounts` does not prompt. */
  const restore = async () => {
    const remembered = providerStore.read();
    if (!remembered) return;
    const info = providers.find((entry) => entry.uuid === remembered);
    if (!info) return;
    try {
      const accounts = await readAccounts(info.provider);
      const address = accounts[0];
      if (!address) return;
      const chainId = await readChainId(info.provider);
      watch(info.provider, info.name);
      walletStore.set({ status: "connected", address, chainId, providerName: info.name, provider: info.provider });
    } catch {
      // A wallet that refuses a silent read is simply not restored.
    }
  };

  openButton.addEventListener("click", () => {
    if (panel.hidden) {
      openPanel();
      void discoverAndRender(true).then(() => render(walletStore.get()));
    } else closePanel();
  });

  switchButton?.addEventListener("click", async () => {
    const state = walletStore.get();
    if (!state.provider) return;
    switchButton.disabled = true;
    say("Asking the wallet to switch.");
    const result = await switchToArc(state.provider);
    switchButton.disabled = false;
    if (!result.ok) {
      say(`The wallet did not switch: ${result.message}`);
      return;
    }
    const chainId = await readChainId(state.provider).catch(() => null);
    walletStore.set({ chainId });
    say(`Switched. The chip above now reads ${networkName()}.`);
  });

  forgetButton?.addEventListener("click", () => {
    providerStore.write(null);
    walletStore.set({ status: "idle", address: null, chainId: null, provider: null, providerName: null });
    closePanel();
  });

  document.addEventListener("click", (event) => {
    if (panel.hidden) return;
    if (!root.contains(event.target as Node)) closePanel();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) closePanel();
  });

  walletStore.subscribe(render);
  await discoverAndRender();
  await restore();
  render(walletStore.get());
}
