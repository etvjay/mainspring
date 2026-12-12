/**
 * The live agreement view.
 *
 * The step rail is the product: seven phases, each with its own explanation, actor, stored facts and
 * a next step. A phase that has not happened is said so in place. The run is read from the service's
 * recent ledger; when that ledger no longer holds it, the committed record of the same settlement is
 * shown and named as such.
 */
import { ApiError, apiJson } from "../lib/api";
import { RECORDED_RUN, type WatchRun, splitPercent, watchRunFromApi } from "../content/watch-demo";
import {
  type AgreementStep,
  agreementIdFromLocation,
  agreementSteps,
  agreementSummary,
} from "../lib/agreement-steps";
import { loadRecent } from "../lib/runs";
import { bpsPercent, money, shortHex } from "../lib/format";
import { agreementPath, withBase } from "../lib/url";

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(typeof child === "string" ? document.createTextNode(child) : child);
  return node;
};

const link = (href: string, text: string, mono = true): HTMLAnchorElement => {
  const anchor = el("a", { href, target: "_blank", rel: "noreferrer" });
  anchor.textContent = text;
  if (mono) anchor.className = "mono";
  return anchor;
};

function factRow(fact: { label: string; value: string; kind: string; href?: string; note?: string }): HTMLElement {
  const row = el("div", { class: "fact", "data-kind": fact.kind });
  row.append(el("dt", {}, fact.label));
  const value = el("dd");
  value.append(fact.href ? link(fact.href, fact.value) : document.createTextNode(fact.value));
  if (fact.note) value.append(el("span", { class: "fact-note" }, fact.note));
  row.append(value);
  return row;
}

function panel(step: AgreementStep, run: WatchRun, index: number, total: number): Node[] {
  const head = el("div", { class: "card-head" });
  const kicker = el("div", { class: "frame-kicker" });
  kicker.append(
    el("span", { class: "actor-badge", "data-role": step.actorRole }, step.actor),
    el("span", {}, `Phase ${index + 1} of ${total} · ${step.status === "done" ? "recorded" : "pending"}`),
  );
  const status = el(
    "span",
    { class: "chip", "data-tone": step.status === "done" ? "live" : "warn" },
    step.status === "done" ? "done" : step.status === "pending" ? "pending" : "partly recorded",
  );
  head.append(kicker, status);

  const title = el("h2", { class: "frame-title", style: "margin-top:0.6rem" }, step.title);
  const explanation = el("dl", { class: "explain", style: "margin-top:0.9rem" });
  for (const [label, text] of [
    ["What this does", step.what],
    ["Who acts", step.who],
    ["What was stored", step.stored],
    ["What comes next", step.next],
  ] as const) {
    explanation.append(el("div", {}, el("dt", {}, label), el("dd", {}, text)));
  }

  const facts = el("dl", { class: "facts" });
  for (const fact of step.facts) facts.append(factRow(fact));

  const nodes: Node[] = [head, title, explanation, facts];

  if (step.id === "juror" && run.verdict) {
    const cites = el("ul", { class: "cites" });
    for (const citation of run.verdict.citations) {
      const item = el("li", { class: "cite" });
      item.append(el("span", { class: "cite-ref" }, citation.ref), document.createTextNode(`"${citation.excerpt}"`));
      cites.append(item);
    }
    if (run.verdict.citations.length > 0) {
      const wrap = el("div", { style: "margin-top:1rem" });
      wrap.append(el("p", { class: "card-title" }, "What the juror quoted"), cites);
      nodes.push(wrap);
    }
  }

  if (step.id === "settle") {
    const percent = splitPercent(run.releaseBps);
    const split = el("div", { class: "split" });
    const bar = el("div", { class: "split-bar", "aria-hidden": "true" });
    bar.append(el("i", { style: `width:${percent.released}%` }), el("i", { style: `width:${percent.refunded}%` }));
    const legend = el("div", { class: "split-legend" });
    legend.append(
      el("span", {}, `${money(run.releasedUsdc)} released · ${bpsPercent(run.releaseBps)}`),
      el("span", {}, `${money(run.refundedUsdc)} refunded · ${bpsPercent(10_000 - run.releaseBps)}`),
    );
    split.append(bar, legend);
    nodes.push(split);
  }

  return nodes;
}

function summaryCard(run: WatchRun): HTMLElement {
  const summary = agreementSummary(run);
  const card = el("div");
  const head = el("div", { class: "card-head" });
  head.append(
    el("h2", { class: "card-title" }, "The agreement"),
    el(
      "span",
      { class: "chip", "data-tone": summary.settled ? "live" : "warn" },
      summary.settled ? "settled on Arc" : "not settled",
    ),
  );

  const stats = el("div", { class: "stats" });
  for (const [label, value, note] of [
    ["Escrow", money(summary.escrowUsdc), "held by the registry"],
    ["Released", money(summary.releasedUsdc), `${bpsPercent(summary.releaseBps)} to the payee`],
    ["Refunded", money(summary.refundedUsdc), `${bpsPercent(10_000 - summary.releaseBps)} to the payer`],
  ] as const) {
    const cell = el("div", { class: "card", style: "background:var(--shell-inset)" });
    cell.append(
      el("p", { class: "card-title" }, label),
      el("p", { style: "margin-top:0.35rem;font-family:var(--font-display);font-size:1.35rem;letter-spacing:-0.02em" }, value),
      el("p", { class: "hint" }, note),
    );
    stats.append(cell);
  }

  const rows = el("dl", { class: "kv", style: "margin-top:1rem" });
  rows.append(el("dt", {}, "Agreement id"), el("dd", { class: "mono" }, summary.agreementId));
  rows.append(
    el("dt", {}, "Settlement tx"),
    el(
      "dd",
      {},
      summary.settleTx
        ? link(`${summary.explorer}/tx/${summary.settleTx}`, summary.settleTx, true)
        : document.createTextNode("not published for this run"),
    ),
  );
  rows.append(el("dt", {}, "Verdict hash"), el("dd", { class: "mono" }, summary.verdictHash));
  rows.append(
    el("dt", {}, "Registry"),
    el("dd", {}, link(`${summary.explorer}/address/${summary.registry}`, summary.registry, true)),
  );

  card.append(head, stats, rows);
  return card;
}

export async function mountAgreement(root: HTMLElement): Promise<void> {
  const stateBox = root.querySelector<HTMLElement>("[data-agr-state]");
  const view = root.querySelector<HTMLElement>("[data-agr]");
  const stepsBox = root.querySelector<HTMLElement>("[data-agr-steps]");
  const panelBox = root.querySelector<HTMLElement>("[data-agr-panel]");
  const summaryBox = root.querySelector<HTMLElement>("[data-agr-summary]");
  const titleBox = root.querySelector<HTMLElement>("[data-agr-title]");
  const idBox = root.querySelector<HTMLElement>("[data-agr-id]");
  const sourceBox = root.querySelector<HTMLElement>("[data-agr-source]");
  if (!stateBox || !view || !stepsBox || !panelBox || !summaryBox) return;

  const setState = (tone: string, title: string, nodes: Node[]): void => {
    stateBox.dataset.tone = tone;
    const inner = el("div", { class: "banner", "data-tone": tone });
    inner.append(el("span", { class: "banner-title" }, title), ...nodes);
    stateBox.replaceChildren(inner);
    stateBox.hidden = false;
    view.hidden = true;
  };

  const id = agreementIdFromLocation(location.pathname, location.search, import.meta.env.BASE_URL);
  if (!id) {
    const hint = el("span", {}, "This page shows one agreement. Open one from your recent list, or create a new one.");
    const actions = el("div", { class: "step-nav" });
    const create = el("a", { class: "btn btn--solid", href: withBase("/app/create/") });
    create.textContent = "Create an agreement";
    const recent = el("a", { class: "btn", href: withBase("/app/agreements/") });
    recent.textContent = "See your agreements";
    actions.append(create, recent);
    setState("warn", "No agreement selected", [hint, actions]);
    return;
  }

  let run: WatchRun | null = null;
  let sourceNote = "";
  const fromThisTab = (): Parameters<typeof watchRunFromApi>[0] | null => {
    try {
      const raw = window.sessionStorage.getItem(`mainspring:last-run:${id}`);
      return raw ? (JSON.parse(raw) as Parameters<typeof watchRunFromApi>[0]) : null;
    } catch {
      return null;
    }
  };
  try {
    const live = await apiJson<Parameters<typeof watchRunFromApi>[0]>(`/api/demo/agreements/${id}`, undefined, 12_000);
    if (live?.agreementId) {
      run = watchRunFromApi(live);
      sourceNote = "Read from the service's recent run ledger. Each phase below is what that run returned.";
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      const recent = fromThisTab();
      if (recent?.agreementId) {
        run = watchRunFromApi(recent);
        sourceNote =
          "Read from this browser tab, from the run this page made. The service keeps recent runs in memory, so this copy is what survives a restart.";
      } else if (id === RECORDED_RUN.agreementId.toLowerCase()) {
        run = RECORDED_RUN;
        sourceNote =
          "This is the recorded settlement from the demo. The service's recent ledger no longer holds it, so the committed record is shown, and a phase whose transaction was never published says so.";
      } else {
        const local = loadRecent().find((row) => row.agreementId.toLowerCase() === id);
        const nodes: Node[] = [
          el(
            "span",
            {},
            "The service keeps recent demo runs in memory for 24 hours. This agreement is not in that ledger right now, so the page will not describe steps it cannot read.",
          ),
          el("span", { class: "mono" }, id),
        ];
        if (local) {
          nodes.push(el("span", {}, `${local.title} · ${local.amountUsdc} USDC · recorded in this browser on ${local.createdAt.slice(0, 10)}.`));
        }
        setState("warn", "No recorded run for this agreement", nodes);
        const titleEl = document.querySelector<HTMLElement>("[data-top-title]");
        if (titleEl) titleEl.textContent = local?.title || "Agreement";
        return;
      }
    } else {
      setState("bad", "The service could not be read", [
        el("span", {}, `${error instanceof Error ? error.message : String(error)}. Nothing below is filled in from memory.`),
      ]);
      return;
    }
  }

  if (!run) {
    setState("warn", "Nothing to show", [el("span", {}, "No run was returned for this agreement.")]);
    return;
  }

  const steps = agreementSteps(run);
  const local = loadRecent().find((row) => row.agreementId.toLowerCase() === id);
  if (titleBox) titleBox.textContent = local?.title || "Testnet agreement";
  if (idBox) idBox.textContent = shortHex(run.agreementId, 10, 8);
  if (sourceBox) sourceBox.textContent = sourceNote;
  const topTitle = document.querySelector<HTMLElement>("[data-top-title]");
  if (topTitle) topTitle.textContent = local?.title || "Agreement";
  const topSub = document.querySelector<HTMLElement>("[data-top-sub]");
  if (topSub) topSub.textContent = "Live record · Arc testnet";

  summaryBox.replaceChildren(...summaryCard(run).childNodes);

  let active = 0;
  const paint = (): void => {
    const step = steps[active];
    if (!step) return;
    panelBox.replaceChildren(...panel(step, run as WatchRun, active, steps.length));
    const nav = el("div", { class: "step-nav" });
    const back = el("button", { type: "button", class: "btn" }, "← Previous phase");
    back.disabled = active === 0;
    back.addEventListener("click", () => {
      active = Math.max(0, active - 1);
      paint();
    });
    const forward = el("button", { type: "button", class: "btn btn--solid" }, "Next phase →");
    forward.disabled = active === steps.length - 1;
    forward.addEventListener("click", () => {
      active = Math.min(steps.length - 1, active + 1);
      paint();
    });
    const spacer = el("span", { class: "spacer" });
    const again = el("a", { class: "btn btn--quiet", href: withBase("/app/demo/watch/") });
    again.textContent = "Play it as a recording";
    nav.append(back, forward, spacer, again);
    panelBox.append(nav);

    for (const button of stepsBox.querySelectorAll<HTMLElement>("[data-phase]")) {
      const current = Number(button.dataset.phase) === active;
      button.setAttribute("aria-current", String(current));
    }
  };

  stepsBox.replaceChildren(
    ...steps.map((step, index) => {
      const button = el("button", { type: "button", class: "step-link", "data-phase": String(index) });
      const dot = el("span", {
        class: "step-dot",
        "data-state": step.status === "done" ? "done" : "pending",
      });
      button.append(dot, el("span", {}, step.label));
      button.addEventListener("click", () => {
        active = index;
        paint();
      });
      return button;
    }),
  );

  stateBox.hidden = true;
  view.hidden = false;
  paint();

  // A reader arriving from a link should be able to copy the canonical address for this agreement.
  if (agreementPath(run.agreementId) !== location.pathname) {
    history.replaceState(null, "", agreementPath(run.agreementId));
  }
}
