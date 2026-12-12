/** The overview's recent list: what this browser recorded, nothing more. */
import { loadRecent } from "../lib/runs";
import { agreementPath } from "../lib/url";

export function mountOverview(shell: HTMLElement): void {
  const box = shell.querySelector<HTMLElement>("[data-recent]");
  const count = shell.querySelector<HTMLElement>("[data-recent-count]");
  if (!box) return;

  const rows = loadRecent();
  if (count) count.textContent = rows.length === 0 ? "this browser" : `${rows.length} in this browser`;
  if (rows.length === 0) return;

  const list = document.createElement("div");
  list.className = "rows";
  for (const row of rows) {
    const link = document.createElement("a");
    link.className = "row";
    link.href = agreementPath(row.agreementId);

    const main = document.createElement("span");
    main.className = "row-main";
    const title = document.createElement("span");
    title.className = "row-title";
    title.textContent = row.title || "Untitled agreement";
    const meta = document.createElement("span");
    meta.className = "row-meta";
    meta.textContent = `${row.agreementId.slice(0, 10)}…${row.agreementId.slice(-6)} · ${row.templateId}`;
    main.append(title, meta);

    const amount = document.createElement("span");
    amount.className = "row-amount";
    amount.textContent = `${row.amountUsdc} USDC`;

    const status = document.createElement("span");
    status.className = "chip";
    status.dataset.tone = row.settled ? "live" : "warn";
    status.textContent = row.settled ? "settled" : "not settled";

    link.append(main, amount, status);
    list.append(link);
  }
  box.replaceChildren(list);
}
