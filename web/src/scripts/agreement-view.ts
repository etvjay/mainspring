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
import { counterpartyLink, sendAcceptance } from "../lib/acceptance";
import { waitForReceipt } from "../lib/registration";
import { NETWORKS } from "../content/networks";
import { loadRecent } from "../lib/runs";
import { walletStore } from "../lib/wallet-store";
import { bpsPercent, money, shortHex } from "../lib/format";
import { withBase } from "../lib/url";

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
  const waiting = run.awaitingAcceptance || run.acceptance?.state === "pending";
  head.append(
    el("h2", { class: "card-title" }, "The agreement"),
    el(
      "span",
      { class: "chip", "data-tone": summary.settled ? "live" : "warn" },
      summary.settled ? "settled on Arc" : waiting ? "awaiting the counterparty" : "not settled",
    ),
  );

  const stats = el("div", { class: "stats" });
  for (const [label, value, note] of [
    ["Escrow", money(summary.escrowUsdc), waiting ? "locked, waiting on the signature" : "held by the registry"],
    summary.settled
      ? (["Released", money(summary.releasedUsdc), `${bpsPercent(summary.releaseBps)} to the payee`] as const)
      : (["Released", "nothing yet", "no grade has settled a stage"] as const),
    summary.settled
      ? (["Refunded", money(summary.refundedUsdc), `${bpsPercent(10_000 - summary.releaseBps)} to the payer`] as const)
      : (["Refunded", "nothing yet", "nothing has been returned"] as const),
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
        : document.createTextNode(summary.settled ? "not published for this run" : "no settlement yet"),
    ),
  );
  rows.append(
    el("dt", {}, "Verdict hash"),
    el(
      "dd",
      { class: "mono" },
      summary.verdictHash || (summary.settled ? "not published for this run" : "no verdict yet"),
    ),
  );
  rows.append(
    el("dt", {}, "Registry"),
    el("dd", {}, link(`${summary.explorer}/address/${summary.registry}`, summary.registry, true)),
  );

  card.append(head, stats, rows);
  return card;
}

/**
 * The counterparty panel: what the terms are, who must sign them, and the one place a signature can
 * honestly be produced. A page whose connected address is not the payee says so and offers no button
 * that would fake one.
 */
function counterpartyPanel(run: WatchRun, onChanged: () => void): HTMLElement | null {
  const acceptance = run.acceptance;
  if (!acceptance) return null;

  const card = el("div", { class: "card counterparty", "data-counterparty": acceptance.state });
  const head = el("div", { class: "card-head" });
  const chip = el(
    "span",
    { class: "chip", "data-tone": acceptance.state === "accepted" ? "live" : "warn" },
    acceptance.state === "accepted"
      ? "signed"
      : acceptance.state === "declined"
        ? "declined"
        : acceptance.state === "unavailable"
          ? "not enforced"
          : "awaiting signature",
  );
  head.append(el("h2", { class: "card-title" }, "The counterparty"), chip);
  card.append(head);

  const facts = el("dl", { class: "facts" });
  const fact = (label: string, value: string, note?: string): void => {
    const row = el("div", { class: "fact" });
    row.append(el("dt", {}, label), el("dd", {}, document.createTextNode(value)));
    if (note) row.append(el("span", { class: "fact-note" }, note));
    facts.append(row);
  };

  if (acceptance.state === "accepted") {
    card.append(el("p", {}, "The counterparty signed these exact terms with their own account. The signature is what started the work."));
    fact("Signed by", acceptance.signer, "the agreement's payee");
    if (acceptance.at) fact("Signed at", new Date(acceptance.at).toISOString().replace(".000Z", "Z"));
    fact("Terms hash", acceptance.termsHash, "the policy hash the payer registered");
    if (acceptance.txHash) {
      const link = el("a", { class: "mono", href: `${run.explorer}/tx/${acceptance.txHash}`, target: "_blank", rel: "noreferrer" });
      link.textContent = acceptance.txHash;
      const row = el("div", { class: "fact" });
      row.append(el("dt", {}, "Signature tx"), el("dd", {}, link));
      facts.append(row);
    }
    card.append(facts);
    return card;
  }

  if (acceptance.state === "declined") {
    card.append(
      el(
        "p",
        {},
        "The counterparty declined these terms. Their refusal is recorded and nothing started: the escrow is still locked and no stage opened. Only a new agreement, or their change of mind, moves this forward.",
      ),
    );
    if (acceptance.at) fact("Declined at", new Date(acceptance.at).toISOString().replace(".000Z", "Z"));
    fact("Signed by", acceptance.signer, "the agreement's payee");
    card.append(facts);
    return card;
  }

  if (acceptance.state === "unavailable") {
    card.append(
      el(
        "p",
        {},
        "This registry was deployed before countersigning, so it did not require a signature before the payee could act. " +
          (acceptance.reason ? `The run recorded it as unavailable for this reason: ${acceptance.reason}` : ""),
      ),
    );
    card.append(facts);
    return card;
  }

  // Awaiting the signature: show the terms, then exactly who can sign and how.
  card.append(
    el(
      "p",
      {},
      `These terms are registered and the escrow is locked. Nothing has started: until ${acceptance.signer} signs, the registry refuses every action on this agreement.`,
    ),
  );

  if (run.clause) {
    card.append(
      el("p", { class: "label", style: "margin-top:1rem" }, "The agreement they are signing"),
      el("pre", { class: "pre", "data-terms": "" }, run.clause),
    );
  }

  fact("Must sign", acceptance.signer, "the agreement's payee");
  fact("Terms hash", acceptance.termsHash, "a hash of the text above and its rule");
  card.append(facts);

  const link = counterpartyLink(location.origin, import.meta.env.BASE_URL, run.agreementId);
  const shareRow = el("div", { class: "share" });
  const shareLabel = el("span", { class: "label" }, "Send this link to the counterparty");
  const shareInput = el("input", { class: "inp mono", type: "text", readonly: "", "data-share-link": "" });
  shareInput.value = link;
  const copy = el("button", { type: "button", class: "btn" }, "Copy link");
  copy.addEventListener("click", () => {
    void navigator.clipboard?.writeText(link).then(
      () => {
        copy.textContent = "Copied";
      },
      () => {
        shareInput.select();
      },
    );
  });
  shareRow.append(shareLabel, shareInput, el("div", { class: "step-nav" }, copy));
  card.append(shareRow);

  const wallet = walletStore.get();
  const connected = wallet.status === "connected" ? (wallet.address ?? "") : "";
  const isPayee = connected.toLowerCase() === acceptance.signer.toLowerCase();
  const actions = el("div", { class: "step-nav" });
  const status = el("p", { class: "hint", "data-sign-status": "" });

  const post = async (body: Record<string, unknown>): Promise<void> => {
    status.textContent = "Recording the signature…";
    try {
      await apiJson(`/api/demo/agreements/${run.agreementId}/acceptance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }, 150_000);
      status.textContent = "Recorded. Re-reading the agreement.";
      onChanged();
    } catch (error) {
      status.textContent =
        error instanceof ApiError ? error.message : error instanceof Error ? error.message : String(error);
    }
  };

  if (isPayee && wallet.provider) {
    const sign = el("button", { type: "button", class: "btn btn--solid", "data-sign-wallet": "" }, "Review and sign");
    sign.addEventListener("click", () => {
      void (async () => {
        sign.disabled = true;
        status.textContent = "Waiting for your wallet to send the countersignature…";
        try {
          const txHash = await sendAcceptance({
            provider: wallet.provider as NonNullable<typeof wallet.provider>,
            from: connected,
            registry: run.registry,
            agreementId: run.agreementId,
            termsHash: acceptance.termsHash,
          });
          // The service re-reads `acceptedAt` on chain before it trusts this hash, so the hash has to
          // be a mined transaction. Posting the moment the wallet returns races the block and gets a
          // signature refused that did land.
          const rpc = run.chainId === NETWORKS.mainnet.arc.chainId ? NETWORKS.mainnet.arc.rpc : NETWORKS.testnet.arc.rpc;
          status.textContent = "Waiting for the countersignature to be mined…";
          const receipt = await waitForReceipt(rpc, txHash);
          if (receipt.status !== "success") throw new Error(`the countersignature reverted (${txHash})`);
          await post({ decision: "accept", signer: connected, txHash });
        } catch (error) {
          sign.disabled = false;
          status.textContent = error instanceof Error ? error.message : String(error);
        }
      })();
    });
    const decline = el("button", { type: "button", class: "btn btn--quiet", "data-decline": "" }, "Decline");
    decline.addEventListener("click", () => void post({ decision: "decline", signer: connected }));
    actions.append(sign, decline);
    card.append(
      el(
        "p",
        { class: "hint" },
        "You are the payee on this agreement. Signing sends one Arc transaction from this wallet: it names the agreement and the terms hash above, and the registry records it as your acceptance.",
      ),
      actions,
    );
  } else if (acceptance.enforced) {
    const demoSign = el(
      "button",
      { type: "button", class: "btn", "data-sign-demo": "" },
      "Sign as the counterparty (demo party key)",
    );
    demoSign.addEventListener("click", () => void post({ decision: "accept", signer: acceptance.signer }));
    actions.append(demoSign);
    card.append(
      el(
        "p",
        { class: "hint" },
        connected
          ? `This wallet is ${connected}, not the agreement's payee, so it cannot sign. If the counterparty is the demo party this testnet build funds, the button below has that wallet sign; otherwise send them the link above.`
          : "No wallet is connected here, so this page cannot sign. If the counterparty is the demo party this testnet build funds, the button below has that wallet sign; otherwise send them the link above.",
      ),
      actions,
    );
  }

  card.append(status);
  return card;
}

export async function mountAgreement(root: HTMLElement): Promise<void> {
  const stateBox = root.querySelector<HTMLElement>("[data-agr-state]");
  const view = root.querySelector<HTMLElement>("[data-agr]");
  const stepsBox = root.querySelector<HTMLElement>("[data-agr-steps]");
  const panelBox = root.querySelector<HTMLElement>("[data-agr-panel]");
  const summaryBox = root.querySelector<HTMLElement>("[data-agr-summary]");
  const counterpartyBox = root.querySelector<HTMLElement>("[data-agr-counterparty]");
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

  // The panel's whole job is to say who may sign, which depends on the wallet. A wallet that is
  // still restoring when this page mounts would otherwise leave the payee looking at "no wallet is
  // connected" on the one link that exists to be signed, so it is rebuilt whenever the wallet speaks.
  const paintCounterparty = (): void => {
    if (!counterpartyBox) return;
    const card = counterpartyPanel(run as WatchRun, () => {
      window.location.reload();
    });
    if (card) counterpartyBox.replaceChildren(card);
    else counterpartyBox.replaceChildren();
  };
  paintCounterparty();
  walletStore.subscribe(paintCounterparty);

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
      // A phase is done, still to come, or partly recorded (the commitment landed, its storage leg
      // did not). The rail says which rather than flattening the third into "pending".
      const dot = el("span", { class: "step-dot", "data-state": step.status });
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

  // A link with ?sign=1 is the counterparty's link: it opens on the panel they came to use.
  if (new URLSearchParams(location.search).get("sign") === "1" && counterpartyBox) {
    counterpartyBox.scrollIntoView({ behavior: "smooth", block: "start" });
    counterpartyBox.classList.add("counterparty--focus");
  }

  // A reader arriving from a link should be able to copy the canonical address for this agreement.
  // The id is compared, not the whole URL: a `?sign=1` link keeps its parameter.
  if (new URLSearchParams(location.search).get("id") !== run.agreementId.toLowerCase()) {
    const params = new URLSearchParams(location.search);
    params.set("id", run.agreementId.toLowerCase());
    history.replaceState(null, "", `${withBase("/app/a/")}?${params.toString()}`);
  }
}
