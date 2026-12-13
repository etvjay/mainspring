/**
 * The guided wizard, rendered from the state machine in `lib/wizard.ts`.
 *
 * One step on screen at a time: the agreement first, then the parties, the proof, the money and the
 * registration. Each step explains itself before it asks anything, the rail only lets you revisit what
 * you already reached, and the last step sends exactly the body the service takes.
 *
 * A template is a shortcut inside step one, never a gate in front of it: the clause field is empty on
 * arrival and a blank agreement can be written and registered without touching an example.
 */
import { ApiError, apiJson } from "../lib/api";
import { type TemplateId, TEMPLATES } from "../content/templates";
import { STEP_COPY } from "../content/wizard-copy";
import { agreementPath } from "../lib/url";
import { isArc } from "../lib/wallet";
import { participationBlocked, walletStore } from "../lib/wallet-store";
import {
  MAX_AMOUNT_USDC,
  type WizardData,
  type WizardStepId,
  WIZARD_STEPS,
  addRequirement,
  applyPaste,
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
  awaitingAcceptance?: boolean;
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

/** One line of the "what Arc sees, what stays sealed" disclosure. */
const disclosure = (state: "public" | "sealed", label: string, detail: string): HTMLElement => {
  const row = el("div", { class: "disclose-row", "data-state": state });
  row.append(el("span", { class: "disclose-tag" }, state === "public" ? "On Arc" : "Sealed"), el("dt", {}, label));
  row.append(el("dd", {}, detail));
  return row;
};

export function mountWizard(root: HTMLElement, mode: WizardMode): void {
  const railBox = root.querySelector<HTMLElement>("[data-wizard-rail]");
  const bodyBox = root.querySelector<HTMLElement>("[data-wizard-body]");
  const runBox = root.querySelector<HTMLElement>("[data-run-state]");
  if (!railBox || !bodyBox) return;

  /** A live agreement is registered and then waits; the demo party plays the counterparty otherwise. */
  const live = mode === "create";

  let state = initialWizard();
  let payerFromWallet = false;
  let busy = false;
  /** The paste box is unsaved input, so it survives a re-render in a closure rather than in the state. */
  let pasted = "";
  let pasteNote = "";
  let showExamples = false;
  /** A step only shows a problem for a field the visitor has edited, or after a failed attempt to move on. */
  const touched = new Set<string>();
  let attempted = false;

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

  const renderRail = (): void => {
    railBox.replaceChildren(
      ...WIZARD_STEPS.map((step, index) => {
        const button = el("button", {
          type: "button",
          class: "wiz-step",
          "aria-current": step.id === state.step ? "step" : "false",
          "data-done": String(
            index < state.furthest || (index < stepIndex(state.step) && isStepComplete(step.id, state.data)),
          ),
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
      primary.textContent = live ? "Register the agreement" : "Run it on Arc testnet";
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
    return el("div", { class: "wiz-head" }, el("h2", {}, step?.title ?? ""), el("p", {}, copy.intro));
  };

  /** Step one: the agreement itself, with paste as a first-class affordance and examples as a shortcut. */
  const stepAgreement = (): HTMLElement => {
    const wrap = el("div");

    const titleField = el("div", { class: "field", "data-field": "title" });
    const title = el("input", {
      class: "inp",
      type: "text",
      "data-title": "",
      maxlength: "120",
      "aria-label": "Agreement title",
    });
    title.value = state.data.title;
    title.placeholder = "What this agreement is for";
    title.addEventListener("input", () => {
      touched.add("title");
      state = setField(state, "title", title.value);
      refresh();
    });
    titleField.append(fieldLabel("Title"), title, el("span", { class: "problem" }));

    const clauseField = el("div", { class: "field", "data-field": "clause" });
    const clause = el("textarea", {
      class: "ta ta--clause",
      rows: "12",
      "data-clause-text": "",
      maxlength: "2000",
      "aria-label": "The agreement, in plain language",
      placeholder: "The work is complete when… Write it the way you would say it to the other person.",
    });
    clause.value = state.data.clause;
    const count = el("span", { class: "hint", "data-count": "" });
    clause.addEventListener("input", () => {
      touched.add("clause");
      state = setField(state, "clause", clause.value);
      refresh();
    });
    clauseField.append(
      fieldLabel("The agreement", "in plain language, the way you would say it"),
      clause,
      el("span", { class: "problem" }),
      count,
    );

    // Paste, first class: their words go in unchanged.
    const pasteBlock = el("div", { class: "paste" });
    const pasteHead = el("div", { class: "paste-head" });
    pasteHead.append(
      el("span", { class: "label" }, "Paste an agreement we already wrote"),
      el("span", { class: "label-note" }, "Keep their words. Nothing is rewritten."),
    );
    const pasteBox = el("textarea", {
      class: "ta",
      rows: "5",
      "data-paste-text": "",
      "aria-label": "Paste an agreement you already wrote",
      placeholder: "Paste the agreement here, then use these words.",
    });
    pasteBox.value = pasted;
    pasteBox.addEventListener("input", () => {
      pasted = pasteBox.value;
      const button = pasteBlock.querySelector<HTMLButtonElement>("[data-use-paste]");
      if (button) button.disabled = pasted.trim().length === 0;
    });
    const usePaste = el("button", { type: "button", class: "btn", "data-use-paste": "" }, "Use these words");
    usePaste.disabled = pasted.trim().length === 0;
    usePaste.addEventListener("click", () => {
      if (pasted.trim().length === 0) return;
      state = applyPaste(state, pasted);
      pasteNote = `Using the ${state.data.clause.length} characters you pasted, unchanged.`;
      touched.add("clause");
      touched.add("title");
      render();
    });
    const pasteNoteLine = el("p", { class: "hint", "data-paste-note": "" }, pasteNote);
    pasteBlock.append(pasteHead, pasteBox, el("div", { class: "step-nav" }, usePaste), pasteNoteLine);

    // Examples are secondary: a shortcut for a blank page, never a requirement.
    const examples = el("div", { class: "examples" });
    const toggle = el("button", { type: "button", class: "btn btn--quiet", "aria-expanded": String(showExamples) });
    toggle.textContent = showExamples ? "Hide the examples" : "Start from an example";
    toggle.addEventListener("click", () => {
      showExamples = !showExamples;
      render();
    });
    examples.append(toggle);
    if (showExamples) {
      const grid = el("div", { class: "tpl-grid", role: "group", "aria-label": "Example agreements" });
      for (const template of TEMPLATES) {
        const button = el(
          "button",
          { type: "button", class: "tpl", "aria-pressed": String(state.data.templateId === template.id) },
          el("span", { class: "tpl-name" }, template.name),
          el("span", { class: "tpl-copy" }, template.blurb),
        );
        button.addEventListener("click", () => {
          state = withTemplate(state, template.id as TemplateId);
          pasteNote = `Started from "${template.name}". Every word below is yours to edit.`;
          render();
        });
        grid.append(button);
      }
      examples.append(grid);
    }

    wrap.append(titleField, clauseField, pasteBlock, examples);
    return wrap;
  };

  const stepParties = (): HTMLElement => {
    const wrap = el("div");
    const row = el("div", { class: "field-row" });

    const payerField = el("div", { class: "field", "data-field": "payer" });
    const payer = el("input", {
      class: "inp mono",
      type: "text",
      "data-payer": "",
      spellcheck: "false",
      autocomplete: "off",
      "aria-label": "Payer address",
    });
    payer.value = state.data.payer;
    payer.placeholder = "0x… the address that funds the escrow";
    payer.addEventListener("input", () => {
      payerFromWallet = false;
      touched.add("payer");
      state = setField(state, "payer", payer.value);
      refresh();
    });
    payerField.append(fieldLabel("Payer", "you, funding the escrow"), payer, el("span", { class: "problem" }));

    const payeeField = el("div", { class: "field", "data-field": "payee" });
    const payee = el("input", {
      class: "inp mono",
      type: "text",
      "data-payee": "",
      spellcheck: "false",
      autocomplete: "off",
      "aria-label": "Counterparty address",
    });
    payee.value = state.data.payee;
    payee.placeholder = "0x… the counterparty who signs and does the work";
    payee.addEventListener("input", () => {
      touched.add("payee");
      state = setField(state, "payee", payee.value);
      refresh();
    });
    payeeField.append(fieldLabel("Counterparty", "signs, then does the work"), payee, el("span", { class: "problem" }));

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
            ? `Connected on Arc testnet as ${wallet.address}. It defaults to the payer above. On this testnet build the demo's funded wallet signs the registration; your wallet proves who you are.`
            : `Connected as ${wallet.address}, but on chain ${wallet.chainId ?? "?"}. Switch to Arc testnet before registering; the escrow can only settle on chain 5042002.`
          : "You can fill both addresses by hand. A wallet is not required to register a testnet agreement; it is required to participate in the demo.",
      ),
    );

    const disclosureList = el("dl", { class: "disclose" });
    disclosureList.append(
      disclosure("public", "The two addresses", "Written to the registry on Arc, readable by anyone."),
      disclosure("public", "The escrow and the policy hash", "The amount, the stage count and a hash of the terms."),
      disclosure("sealed", "The agreement text", "Pinned to storage; Arc holds only its hash. Anyone holding the link can read it."),
      disclosure("sealed", "The evidence", "Sealed under the agreement's policy before it is stored. Only its hash goes on chain."),
    );

    wrap.append(row, banner, el("p", { class: "label" }, "What becomes public, and what stays sealed"), disclosureList);

    if (wallet.status === "connected" && wallet.chainId !== null && !isArc(wallet.chainId)) {
      const switchButton = el("button", { type: "button", class: "btn" }, "Switch to Arc testnet");
      switchButton.addEventListener("click", () => {
        root.querySelector<HTMLElement>("[data-wallet-open]")?.click();
      });
      wrap.append(el("div", { class: "step-nav" }, switchButton));
    }
    return wrap;
  };

  const stepProof = (): HTMLElement => {
    const wrap = el("div");
    const ruleField = el("div", { class: "field", "data-field": "requirements" });
    const list = el("div", { class: "rule-list", "data-rules": "" });
    state.data.requirements.forEach((requirement, index) => {
      const row = el("div", { class: "rule-row" });
      const input = el("input", {
        class: "inp",
        type: "text",
        "data-rule": String(index),
        "aria-label": `Evidence rule ${index + 1}`,
      });
      input.value = requirement;
      input.placeholder = "e.g. a link to the staging build";
      input.addEventListener("input", () => {
        touched.add("requirements");
        state = setRequirement(state, index, input.value);
        refresh();
      });
      const remove = el(
        "button",
        { type: "button", class: "icon-btn", "aria-label": `Remove evidence rule ${index + 1}` },
        "×",
      );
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
    ruleField.append(fieldLabel("What the counterparty must submit"), list, el("span", { class: "problem" }), add);

    const evidenceField = el("div", { class: "field", "data-field": "evidence" });
    const evidence = el("textarea", {
      class: "ta",
      rows: "7",
      "data-evidence-text": "",
      maxlength: "8000",
      "aria-label": "The evidence",
    });
    evidence.value = state.data.evidence;
    evidence.placeholder = "The evidence this run should grade. Paste it here as the counterparty would submit it.";
    evidence.addEventListener("input", () => {
      touched.add("evidence");
      state = setField(state, "evidence", evidence.value);
      refresh();
    });
    evidenceField.append(
      fieldLabel("The evidence", "what the juror reads"),
      evidence,
      el("span", { class: "problem" }),
      el("span", { class: "hint" }, "Only a fingerprint of this text is committed on Arc. The text is sealed before storage."),
    );

    wrap.append(ruleField, evidenceField);
    return wrap;
  };

  const stepEscrow = (): HTMLElement => {
    const wrap = el("div");
    const row = el("div", { class: "field-row" });

    const amountField = el("div", { class: "field", "data-field": "amount" });
    const amount = el("input", {
      class: "inp mono",
      type: "number",
      step: "0.001",
      min: "0.001",
      max: String(MAX_AMOUNT_USDC),
      "aria-label": "Escrow amount in USDC",
    });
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
    dateField.append(fieldLabel("Due date", "written into the agreement"), date, el("span", { class: "problem" }));

    row.append(amountField, dateField);

    const note = el(
      "div",
      { class: "banner" },
      el("span", { class: "banner-title" }, "What the chain enforces"),
      el(
        "span",
        {},
        "The testnet runner registers a one day term and a fixed window for evidence. The date above is part of the agreement text the juror reads, and it is not enforced by the contract on this build.",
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
      ["Counterparty", data.payee || "not set"],
      ["Escrow", `${data.amountUsdc} USDC`],
      ["Due date", data.dueDate || "not set"],
      [
        "Evidence",
        `${data.requirements.filter((item) => item.trim()).length} required items, ${data.evidence.trim().length} characters supplied`,
      ],
    ] as const) {
      pair.append(el("dt", {}, key), el("dd", { class: /^0x/.test(value) ? "mono" : "" }, value));
    }

    const clauseCard = el("div", { class: "card" });
    clauseCard.append(
      el("div", { class: "card-head" }, el("h3", { class: "card-title" }, "The text the counterparty signs")),
      el("pre", { class: "pre" }, runPayload(data, { awaitSignature: live }).clause),
    );

    const next = el("div", { class: "banner", "data-tone": "live" });
    next.append(
      el("span", { class: "banner-title" }, live ? "What happens when you register" : "What happens when you run it"),
      el(
        "span",
        {},
        live
          ? `The demo's funded payer registers the terms and escrows ${data.amountUsdc} USDC. The agreement then waits: the counterparty at ${data.payee || "the address above"} opens the link, reads this text, and signs. Nothing starts until they do.`
          : "The demo's funded parties play both sides: the payer registers and escrows, the counterparty signs, the evidence is graded and the escrow settles. The counterparty's signature here is played by the demo party, and the page says so.",
      ),
    );

    const failures = validateStep("review", data);
    wrap.append(pair, clauseCard, next);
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
      if (!data.payee.trim()) map.payee = "Enter the counterparty address.";
      else if (!isAddress(data.payee)) map.payee = "0x followed by 40 hex characters.";
      else if (isAddress(data.payer) && data.payer.toLowerCase() === data.payee.toLowerCase()) {
        map.payee = "The counterparty cannot be the payer.";
      }
    }
    if (state.step === "agreement") {
      if (data.title.trim().length < 3) map.title = "At least three characters.";
      for (const problem of validateStep("agreement", data)) {
        if (problem.includes("Write the agreement")) map.clause = "Write the agreement, or paste one you already wrote.";
        else if (problem.includes("2000")) map.clause = problem;
      }
    }
    if (state.step === "proof") {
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
    const blocked = mode === "participate" ? participationBlocked(walletStore.get()) : null;
    if (blocked) {
      showRunState("warn", "Connect a wallet on Arc testnet", blocked);
      root.querySelector<HTMLElement>("[data-wallet-open]")?.click();
      return;
    }

    const payload = runPayload(state.data, { awaitSignature: live });
    busy = true;
    refresh();
    showRunState(
      "live",
      live ? "Registering" : "Running",
      live
        ? "Registering the terms, pinning the agreement and funding the escrow. About twenty seconds; then it waits for the counterparty."
        : "Registering the agreement, funding the escrow, pinning its documents, then the counterparty signs, the evidence is graded and the escrow settles. About twenty seconds.",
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
        awaitingAcceptance: result.awaitingAcceptance === true,
      });
      showRunState(
        "live",
        result.awaitingAcceptance ? "Registered, waiting on the counterparty" : "Settled",
        result.awaitingAcceptance
          ? "Opening the agreement. It shows who must sign, the terms they will sign, and the link to send them."
          : "Opening the agreement. Every step, hash and payout is on the next page.",
      );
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
      case "agreement":
        bodyBox.append(stepAgreement());
        break;
      case "parties":
        bodyBox.append(stepParties());
        break;
      case "proof":
        bodyBox.append(stepProof());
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
