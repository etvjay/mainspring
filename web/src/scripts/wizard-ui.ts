/**
 * The guided wizard, rendered from the state machine in `lib/wizard.ts`.
 *
 * One step on screen at a time. Each step explains itself before it asks anything, the rail only lets
 * you revisit what you already reached, and the last step sends exactly the body the service takes.
 */
import { ApiError, apiJson } from "../lib/api";
import { type TemplateId, TEMPLATES } from "../content/templates";
import { STEP_COPY } from "../content/wizard-copy";
import { agreementPath } from "../lib/url";
import { isArc } from "../lib/wallet";
import { walletStore } from "../lib/wallet-store";
import {
  MAX_AMOUNT_USDC,
  type WizardData,
  type WizardStepId,
  WIZARD_STEPS,
  addRequirement,
  back,
  composedClause,
  goTo,
  initialWizard,
  isAddress,
  isStepComplete,
  next,
  progressLabel,
  removeRequirement,
  runPayload,
  setField,
  setRequirement,
  stepIndex,
  validateStep,
  withTemplate,
} from "../lib/wizard";
import { rememberAgreement } from "../lib/runs";

export type WizardMode = "create" | "participate";

interface RunResult {
  agreementId: string;
  runId: string;
  settled: boolean;
  split: { releasedUsdc: string; refundedUsdc: string };
  [key: string]: unknown;
}

/** The run this tab just made, so the agreement view opens even before the service's ledger is read. */
const LAST_RUN_KEY = "mainspring:last-run";

function keepLastRun(result: RunResult): void {
  try {
    window.sessionStorage.setItem(`${LAST_RUN_KEY}:${result.agreementId.toLowerCase()}`, JSON.stringify(result));
  } catch {
    // A blocked session storage must not fail a settlement that already happened on chain.
  }
}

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

const fieldLabel = (text: string, note?: string): HTMLElement => {
  const label = el("span", { class: "label" }, text);
  if (note) label.append(el("span", { class: "label-note" }, note));
  return label;
};

export function mountWizard(root: HTMLElement, mode: WizardMode): void {
  const railBox = root.querySelector<HTMLElement>("[data-wizard-rail]");
  const bodyBox = root.querySelector<HTMLElement>("[data-wizard-body]");
  const runBox = root.querySelector<HTMLElement>("[data-run-state]");
  if (!railBox || !bodyBox) return;

  let state = initialWizard();
  let payerFromWallet = false;
  let busy = false;
  /** A step only shows a problem for a field the visitor has edited, or after a failed attempt to move on. */
  const touched = new Set<string>();
  let attempted = false;

  const matterOf = (data: WizardData): string => (data.title.trim() || "a testnet agreement");

  // A connected wallet is the default payer, and stops being the default once the visitor edits it.
  walletStore.subscribe((wallet) => {
    if (wallet.status === "connected" && wallet.address) {
      if (!state.data.payer || payerFromWallet) {
        payerFromWallet = true;
        state = setField(state, "payer", wallet.address);
        const input = bodyBox.querySelector<HTMLInputElement>("[data-payer]");
        if (input && !input.value) input.value = wallet.address;
      }
    }
  });

  const setProblem = (container: HTMLElement, problems: string[]): void => {
    const line = container.querySelector<HTMLElement>(".problem");
    if (!line) return;
    line.textContent = problems[0] ?? "";
    container.dataset.invalid = problems.length > 0 ? "true" : "false";
  };

  const renderRail = (): void => {
    railBox.replaceChildren(
      ...WIZARD_STEPS.map((step, index) => {
        const button = el("button", {
          type: "button",
          class: "wiz-step",
          "aria-current": step.id === state.step ? "step" : "false",
          "data-done": String(index < state.furthest || (index < stepIndex(state.step) && isStepComplete(step.id, state.data))),
        });
        button.append(el("span", { class: "wiz-num" }, String(index + 1)), el("span", { class: "wiz-label" }, step.label));
        if (index <= state.furthest) {
          button.addEventListener("click", () => {
            state = goTo(state, step.id);
            render();
          });
        } else {
          button.disabled = true;
        }
        return el("li", {}, button);
      }),
    );
    for (const item of railBox.querySelectorAll("li > button[aria-current='step']")) {
      item.closest("li")?.setAttribute("aria-current", "step");
    }
  };

  const footer = (): HTMLElement => {
    const bar = el("div", { class: "wiz-foot" });
    const backButton = el("button", { type: "button", class: "btn" }, "← Back");
    backButton.disabled = stepIndex(state.step) === 0 || busy;
    backButton.addEventListener("click", () => {
      state = back(state);
      render();
    });

    const spacer = el("span", { class: "spacer" });
    const progress = el("span", { class: "wiz-progress" }, progressLabel(state));
    const primary = el("button", { type: "button", class: "btn btn--solid" });

    if (state.step === "review") {
      primary.textContent = mode === "participate" ? "Run it on Arc testnet" : "Create and run";
      primary.disabled = busy;
      primary.addEventListener("click", () => void submit());
    } else {
      primary.textContent = "Next →";
      primary.disabled = busy;
      if (isStepComplete(state.step, state.data)) primary.classList.add("btn--solid");
      primary.dataset.ready = String(isStepComplete(state.step, state.data));
      primary.addEventListener("click", () => {
        if (!isStepComplete(state.step, state.data)) {
          attempted = true;
          refresh();
          return;
        }
        touched.clear();
        attempted = false;
        state = next(state);
        render();
      });
    }

    bar.append(backButton, progress, spacer, primary);
    return bar;
  };

  const explanation = (): HTMLElement => {
    const copy = STEP_COPY[state.step];
    const grid = el("dl", { class: "explain" });
    for (const [label, value] of [
      ["What this does", copy.what],
      ["Who acts", copy.who],
      ["Where it is written", copy.where],
      ["If it fails", copy.failure],
    ] as const) {
      grid.append(el("div", {}, el("dt", {}, label), el("dd", {}, value)));
    }
    return grid;
  };

  const head = (): HTMLElement => {
    const copy = STEP_COPY[state.step];
    const step = WIZARD_STEPS[stepIndex(state.step)];
    return el(
      "div",
      { class: "wiz-head" },
      el("h2", {}, step?.title ?? ""),
      el("p", {}, copy.intro),
    );
  };

  const stepKind = (): HTMLElement => {
    const grid = el("div", { class: "tpl-grid", role: "group", "aria-label": "Template" });
    for (const template of TEMPLATES) {
      const button = el(
        "button",
        {
          type: "button",
          class: "tpl",
          "aria-pressed": String(state.data.templateId === template.id),
        },
        el("span", { class: "tpl-name" }, template.name),
        el("span", { class: "tpl-copy" }, template.blurb),
      );
      button.addEventListener("click", () => {
        state = withTemplate(state, template.id as TemplateId);
        render();
      });
      grid.append(button);
    }
    const wrap = el("div", { class: "field" }, fieldLabel("Starting point"), grid);
    const best = el(
      "p",
      { class: "hint" },
      TEMPLATES.find((template) => template.id === state.data.templateId)?.bestFor ?? "",
    );
    wrap.append(best);
    return wrap;
  };

  const stepParties = (): HTMLElement => {
    const wrap = el("div");
    const row = el("div", { class: "field-row" });

    const payerField = el("div", { class: "field", "data-field": "payer" });
    const payer = el("input", { class: "inp mono", type: "text", "data-payer": "", spellcheck: "false", autocomplete: "off", "aria-label": "Paying address" });
    payer.value = state.data.payer;
    payer.placeholder = "0x… the address that funds the escrow";
    payer.addEventListener("input", () => {
      payerFromWallet = false;
      touched.add("payer");
      state = setField(state, "payer", payer.value);
      refresh();
    });
    payerField.append(fieldLabel("Payer", "funds the escrow"), payer, el("span", { class: "problem" }));

    const payeeField = el("div", { class: "field", "data-field": "payee" });
    const payee = el("input", { class: "inp mono", type: "text", "data-payee": "", spellcheck: "false", autocomplete: "off", "aria-label": "Paid address" });
    payee.value = state.data.payee;
    payee.placeholder = "0x… the address that is paid";
    payee.addEventListener("input", () => {
      touched.add("payee");
      state = setField(state, "payee", payee.value);
      refresh();
    });
    payeeField.append(fieldLabel("Payee", "does the work"), payee, el("span", { class: "problem" }));

    row.append(payerField, payeeField);

    const wallet = walletStore.get();
    const banner = el("div", { class: "banner", "data-tone": wallet.status === "connected" ? "live" : "warn" });
    banner.append(
      el("span", { class: "banner-title" }, wallet.status === "connected" ? "Your wallet" : "No wallet connected"),
      el(
        "span",
        {},
        wallet.status === "connected" && wallet.address
          ? isArc(wallet.chainId)
            ? `Connected on Arc testnet as ${wallet.address}. It defaults to the payer field above. On this testnet build the demo's funded wallets sign both sides, so your wallet proves who you are rather than spending.`
            : `Connected as ${wallet.address}, but on chain ${wallet.chainId ?? "?"}. Switch to Arc testnet before running; the escrow can only settle on chain 5042002.`
          : "You can fill both addresses by hand. A wallet is not required to run a testnet agreement; it is required to participate in the demo.",
      ),
    );

    wrap.append(row, banner);

    if (wallet.status === "connected" && wallet.chainId !== null && !isArc(wallet.chainId)) {
      const switchButton = el("button", { type: "button", class: "btn" }, "Switch to Arc testnet");
      switchButton.addEventListener("click", () => {
        root.querySelector<HTMLElement>("[data-wallet-open]")?.click();
      });
      wrap.append(el("div", { class: "step-nav" }, switchButton));
    }
    return wrap;
  };

  const stepClause = (): HTMLElement => {
    const wrap = el("div");
    const titleField = el("div", { class: "field", "data-field": "title" });
    const title = el("input", { class: "inp", type: "text", "data-title": "", maxlength: "120", "aria-label": "Agreement title" });
    title.value = state.data.title;
    title.placeholder = "What this agreement is for";
    title.addEventListener("input", () => {
      touched.add("title");
      state = setField(state, "title", title.value);
      refresh();
    });
    titleField.append(fieldLabel("Title"), title, el("span", { class: "problem" }));

    const clauseField = el("div", { class: "field", "data-field": "clause" });
    const clause = el("textarea", { class: "ta", rows: "8", "data-clause-text": "", maxlength: "2000", "aria-label": "The clause" });
    clause.value = state.data.clause;
    clause.placeholder = "The work is complete when…";
    const count = el("span", { class: "hint", "data-count": "" });
    clause.addEventListener("input", () => {
      touched.add("clause");
      state = setField(state, "clause", clause.value);
      refresh();
    });
    clauseField.append(
      fieldLabel("The clause", "the juror grades against this"),
      clause,
      el("span", { class: "problem" }),
      count,
    );

    wrap.append(titleField, clauseField);
    return wrap;
  };

  const stepEvidence = (): HTMLElement => {
    const wrap = el("div");
    const ruleField = el("div", { class: "field", "data-field": "requirements" });
    const list = el("div", { class: "rule-list", "data-rules": "" });
    state.data.requirements.forEach((requirement, index) => {
      const row = el("div", { class: "rule-row" });
      const input = el("input", { class: "inp", type: "text", "data-rule": String(index), "aria-label": `Evidence rule ${index + 1}` });
      input.value = requirement;
      input.placeholder = "e.g. a link to the staging build";
      input.addEventListener("input", () => {
        touched.add("requirements");
        state = setRequirement(state, index, input.value);
        refresh();
      });
      const remove = el("button", { type: "button", class: "icon-btn", "aria-label": `Remove evidence rule ${index + 1}` }, "×");
      remove.addEventListener("click", () => {
        state = removeRequirement(state, index);
        render();
      });
      row.append(input, remove);
      list.append(row);
    });
    const add = el("button", { type: "button", class: "btn btn--quiet" }, "+ Add a rule");
    add.addEventListener("click", () => {
      state = addRequirement(state);
      render();
    });
    ruleField.append(fieldLabel("What the payee must submit"), list, el("span", { class: "problem" }), add);

    const evidenceField = el("div", { class: "field", "data-field": "evidence" });
    const evidence = el("textarea", { class: "ta", rows: "7", "data-evidence-text": "", maxlength: "8000", "aria-label": "The evidence" });
    evidence.value = state.data.evidence;
    evidence.placeholder = "The evidence this run should grade. Paste it here as the payee would submit it.";
    evidence.addEventListener("input", () => {
      touched.add("evidence");
      state = setField(state, "evidence", evidence.value);
      refresh();
    });
    evidenceField.append(
      fieldLabel("The evidence", "what the juror reads"),
      evidence,
      el("span", { class: "problem" }),
      el("span", { class: "hint" }, "Only a fingerprint of this text is committed on Arc. The text itself is what the juror reads."),
    );

    wrap.append(ruleField, evidenceField);
    return wrap;
  };

  const stepEscrow = (): HTMLElement => {
    const wrap = el("div");
    const row = el("div", { class: "field-row" });

    const amountField = el("div", { class: "field", "data-field": "amount" });
    const amount = el("input", { class: "inp mono", type: "number", step: "0.001", min: "0.001", max: String(MAX_AMOUNT_USDC), "aria-label": "Escrow amount in USDC" });
    amount.value = state.data.amountUsdc;
    amount.addEventListener("input", () => {
      touched.add("amount");
      state = setField(state, "amountUsdc", amount.value);
      refresh();
    });
    const presets = el("div", { class: "step-nav" });
    for (const value of ["0.01", "0.02", "0.05"]) {
      const preset = el("button", { type: "button", class: "btn btn--quiet" }, `${value} USDC`);
      preset.addEventListener("click", () => {
        state = setField(state, "amountUsdc", value);
        amount.value = value;
        refresh();
      });
      presets.append(preset);
    }
    amountField.append(fieldLabel("Escrow", "max 0.05 USDC on testnet"), amount, presets, el("span", { class: "problem" }));

    const dateField = el("div", { class: "field", "data-field": "date" });
    const date = el("input", { class: "inp mono", type: "date", "aria-label": "Due date" });
    date.value = state.data.dueDate;
    date.addEventListener("input", () => {
      touched.add("date");
      state = setField(state, "dueDate", date.value);
      refresh();
    });
    dateField.append(fieldLabel("Due date", "written into the clause"), date, el("span", { class: "problem" }));

    row.append(amountField, dateField);

    const note = el(
      "div",
      { class: "banner" },
      el("span", { class: "banner-title" }, "What the chain enforces"),
      el(
        "span",
        {},
        "The testnet runner registers a one day term and a fixed window for evidence. The date above is part of the clause text the juror reads, and it is not enforced by the contract on this build.",
      ),
    );

    wrap.append(row, note);
    return wrap;
  };

  const stepReview = (): HTMLElement => {
    const wrap = el("div", { class: "stack" });
    const data = state.data;
    const pair = el("dl", { class: "kv" });
    for (const [key, value] of [
      ["Title", data.title || "untitled"],
      ["Payer", data.payer || "not set"],
      ["Payee", data.payee || "not set"],
      ["Escrow", `${data.amountUsdc} USDC`],
      ["Due date", data.dueDate || "not set"],
      ["Evidence", `${data.requirements.filter((item) => item.trim()).length} required items, ${data.evidence.trim().length} characters supplied`],
    ] as const) {
      pair.append(el("dt", {}, key), el("dd", { class: /^0x/.test(value) ? "mono" : "" }, value));
    }

    const clauseCard = el("div", { class: "card" });
    clauseCard.append(
      el("div", { class: "card-head" }, el("h3", { class: "card-title" }, "The text the juror grades")),
      el("pre", { class: "pre" }, runPayload(data).clause),
    );

    const failures = validateStep("review", data);
    wrap.append(pair, clauseCard);
    if (failures.length > 0) {
      const banner = el("div", { class: "banner", "data-tone": "warn" });
      banner.append(el("span", { class: "banner-title" }, "Not ready yet"));
      const list = el("ul");
      for (const problem of failures) list.append(el("li", {}, problem));
      banner.append(list);
      wrap.append(banner);
    }
    return wrap;
  };

  /** The first problem for each field on the current step, so the message sits under the input it is about. */
  const fieldProblems = (): Record<string, string> => {
    const data = state.data;
    const map: Record<string, string> = {};
    if (state.step === "parties") {
      if (!data.payer.trim()) map.payer = "Enter the paying address.";
      else if (!isAddress(data.payer)) map.payer = "0x followed by 40 hex characters.";
      if (!data.payee.trim()) map.payee = "Enter the paid address.";
      else if (!isAddress(data.payee)) map.payee = "0x followed by 40 hex characters.";
      else if (isAddress(data.payer) && data.payer.toLowerCase() === data.payee.toLowerCase()) {
        map.payee = "The payee cannot be the payer.";
      }
    }
    if (state.step === "clause") {
      if (data.title.trim().length < 3) map.title = "At least three characters.";
      for (const problem of validateStep("clause", data)) {
        if (problem.includes("at least a sentence")) map.clause = "Write the clause the juror will grade.";
        else if (problem.includes("2000")) map.clause = problem;
      }
    }
    if (state.step === "evidence") {
      if (data.requirements.filter((item) => item.trim()).length === 0) map.requirements = "Name at least one item.";
      if (data.evidence.trim().length < 5) map.evidence = "The evidence needs at least five characters.";
    }
    if (state.step === "escrow") {
      for (const problem of validateStep("escrow", data)) {
        if (problem.includes("USDC") || problem.includes("amount")) map.amount = problem;
        else map.date = problem;
      }
    }
    return map;
  };

  const refresh = (): void => {
    // Validation lines and the primary button, without rebuilding inputs (which would move the cursor).
    const problems = fieldProblems();
    for (const field of bodyBox.querySelectorAll<HTMLElement>("[data-field]")) {
      const line = field.querySelector<HTMLElement>(".problem");
      if (!line) continue;
      const name = field.dataset.field ?? "";
      line.textContent = attempted || touched.has(name) ? (problems[name] ?? "") : "";
    }

    const count = bodyBox.querySelector<HTMLElement>("[data-count]");
    if (count) {
      count.textContent = `${composedClause(state.data).length} of 2000 characters, including the title and the evidence rule.`;
    }

    const primary = bodyBox.querySelector<HTMLButtonElement>(".wiz-foot [data-ready]");
    if (primary) {
      const ready = isStepComplete(state.step, state.data);
      primary.disabled = busy;
      primary.dataset.ready = String(ready);
      primary.classList.toggle("btn--solid", ready);
    }
  };

  const showRunState = (tone: "live" | "warn" | "bad", title: string, message: string): void => {
    if (!runBox) return;
    runBox.hidden = false;
    runBox.dataset.tone = tone;
    runBox.replaceChildren(el("span", { class: "banner-title" }, title), el("span", {}, message));
  };

  const submit = async (): Promise<void> => {
    if (busy) return;
    const wallet = walletStore.get();
    if (mode === "participate" && (wallet.status !== "connected" || !isArc(wallet.chainId))) {
      showRunState(
        "warn",
        "Connect a wallet on Arc testnet",
        wallet.status === "connected"
          ? `This wallet is on chain ${wallet.chainId ?? "?"}. Open the wallet control in the top bar and switch to Arc testnet.`
          : "Participation is gated by a wallet on Arc testnet. Open the wallet control in the top bar to connect.",
      );
      root.querySelector<HTMLElement>("[data-wallet-open]")?.click();
      return;
    }

    const payload = runPayload(state.data);
    busy = true;
    refresh();
    showRunState(
      "live",
      "Running",
      "Registering the agreement, funding the escrow, opening the stage, committing the evidence, grading it and settling. This takes about twenty seconds.",
    );

    try {
      const result = await apiJson<RunResult>(
        "/api/demo/run",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
        150_000,
      );
      keepLastRun(result);
      rememberAgreement({
        agreementId: result.agreementId,
        runId: result.runId,
        title: state.data.title || "Untitled agreement",
        templateId: state.data.templateId,
        amountUsdc: state.data.amountUsdc,
        settled: result.settled,
        releasedUsdc: result.split.releasedUsdc,
        refundedUsdc: result.split.refundedUsdc,
        createdAt: new Date().toISOString(),
      });
      showRunState("live", "Settled", "Opening the agreement. Every step, hash and payout is on the next page.");
      location.href = agreementPath(result.agreementId);
    } catch (error) {
      busy = false;
      refresh();
      const message =
        error instanceof ApiError
          ? `${error.message}${error.retryAfterSeconds ? ` Try again in ${error.retryAfterSeconds}s.` : ""}`
          : error instanceof Error
            ? error.message
            : String(error);
      showRunState(
        "bad",
        "The run stopped",
        `${message} No later step ran. The agreement view would show the step that failed; here nothing was recorded, so there is nothing to open.`,
      );
    }
  };

  const render = (): void => {
    renderRail();
    bodyBox.replaceChildren(head(), explanation());
    switch (state.step) {
      case "kind":
        bodyBox.append(stepKind());
        break;
      case "parties":
        bodyBox.append(stepParties());
        break;
      case "clause":
        bodyBox.append(stepClause());
        break;
      case "evidence":
        bodyBox.append(stepEvidence());
        break;
      case "escrow":
        bodyBox.append(stepEscrow());
        break;
      case "review":
        bodyBox.append(stepReview());
        break;
    }
    bodyBox.append(footer());
    refresh();
    if (runBox) runBox.hidden = runBox.childElementCount === 0;
  };

  render();
}
