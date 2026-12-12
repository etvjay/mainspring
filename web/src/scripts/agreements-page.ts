/** The agreements list: rows this browser recorded, with a local clear. */
import { clearRecent, loadRecent } from "../lib/runs";
import { agreementPath } from "../lib/url";

export function mountAgreements(shell: HTMLElement): void {
  const box = shell.querySelector<HTMLElement>("[data-agreements]");
  const clear = shell.querySelector<HTMLButtonElement>("[data-clear-recent]");
  if (!box) return;

  const paint = (): void => {
    const rows = loadRecent();
    if (rows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const title = document.createElement("p");
      title.className = "empty-title";
      title.textContent = "Nothing yet";
      const copy = document.createElement("p");
      copy.className = "empty-copy";
      copy.textContent =
        "An agreement appears here after its run settles. The row keeps its title, escrow and split so you can find it again without a wallet.";
      empty.append(title, copy);
      box.replaceChildren(empty);
      if (clear) clear.disabled = true;
      return;
    }
    if (clear) clear.disabled = false;

    const list = document.createElement("div");
    list.className = "rows";
    for (const row of rows) {
      const anchor = document.createElement("a");
      anchor.className = "row";
      anchor.href = agreementPath(row.agreementId);

      const main = document.createElement("span");
      main.className = "row-main";
      const title = document.createElement("span");
      title.className = "row-title";
      title.textContent = row.title || "Untitled agreement";
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = `${row.agreementId} · ${row.templateId}`;
      main.append(title, meta);

      const amount = document.createElement("span");
      amount.className = "row-amount";
      amount.textContent = `${row.amountUsdc} USDC`;

      const status = document.createElement("span");
      status.className = "chip";
      status.dataset.tone = row.settled ? "live" : "warn";
      status.textContent = row.settled ? `${row.releasedUsdc} released` : "not settled";

      const date = document.createElement("span");
      date.className = "row-meta row-date";
      date.textContent = row.createdAt.slice(0, 10);

      anchor.append(main, amount, status, date);
      list.append(anchor);
    }
    box.replaceChildren(list);
  };

  clear?.addEventListener("click", () => {
    clearRecent();
    paint();
    window.dispatchEvent(new CustomEvent("mainspring:recent-changed"));
  });

  paint();
}
