/**
 * The shell's own behaviour: the mobile drawer, and the sidebar's list of the visitor's agreements.
 *
 * Nothing here fetches a number. The list comes from what this browser recorded when a run finished,
 * and each row links back to the agreement view, which re-reads the service.
 */
import { agreementPath } from "../lib/url";
import { loadRecent } from "../lib/runs";
import { mountWallet } from "./wallet-ui";

const setDrawer = (shell: HTMLElement, open: boolean) => {
  shell.dataset.drawer = open ? "open" : "closed";
  for (const button of shell.querySelectorAll<HTMLElement>("[data-drawer-open]")) {
    button.setAttribute("aria-expanded", String(open));
  }
  const scrim = shell.querySelector<HTMLElement>("[data-drawer-scrim]");
  if (scrim) scrim.hidden = !open;
};

function paintRecent(shell: HTMLElement): void {
  const list = shell.querySelector<HTMLElement>("[data-side-list]");
  if (!list) return;
  const rows = loadRecent();
  list.replaceChildren();
  if (rows.length === 0) {
    const empty = document.createElement("li");
    empty.className = "side-empty";
    empty.textContent = "Nothing yet. Your first agreement appears here.";
    list.append(empty);
    return;
  }
  for (const row of rows.slice(0, 6)) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.className = "side-item";
    link.href = agreementPath(row.agreementId);
    const name = document.createElement("span");
    name.className = "side-item-name";
    name.textContent = row.title || "Untitled agreement";
    const meta = document.createElement("span");
    meta.className = "side-item-meta";
    meta.textContent = `${row.amountUsdc} USDC · ${row.settled ? "settled" : "not settled"}`;
    link.append(name, meta);
    item.append(link);
    list.append(item);
  }
}

export function mountShell(shell: HTMLElement): void {
  setDrawer(shell, false);

  shell.querySelector("[data-drawer-open]")?.addEventListener("click", () => setDrawer(shell, true));
  shell.querySelector("[data-drawer-close]")?.addEventListener("click", () => setDrawer(shell, false));
  shell.querySelector("[data-drawer-scrim]")?.addEventListener("click", () => setDrawer(shell, false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && shell.dataset.drawer === "open") setDrawer(shell, false);
  });
  // A drawer that stays open after a navigation covers the page it just opened.
  for (const link of shell.querySelectorAll<HTMLAnchorElement>(".shell-side a[href]")) {
    link.addEventListener("click", () => setDrawer(shell, false));
  }

  paintRecent(shell);

  const wallet = shell.querySelector<HTMLElement>("[data-wallet]");
  if (wallet) void mountWallet(wallet);
}
