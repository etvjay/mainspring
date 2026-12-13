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
import { ApiError, apiJson, publicTokenFor } from "../lib/api";
import { NETWORKS } from "../content/networks";
import { apiBaseFor, arcFor } from "../content/settled";
import { selectedNetwork } from "../lib/network-store";
import { type Call, formatUsdcUnits, sendCall, usdcBalanceOf, waitForReceipt } from "../lib/registration";
import { type TemplateId, TEMPLATES } from "../content/templates";
import { STEP_COPY } from "../content/wizard-copy";
import { agreementPath, withBase } from "../lib/url";
import { isArc } from "../lib/wallet";
import { participationBlocked, walletStore } from "../lib/wallet-store";
import {
  MAX_AMOUNT_USDC,
  MAX_CLAUSE_CHARS,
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

interface DraftResult {
  agreementId: string;
  transactions: {
    chainId: number;
    explorer: string;
    approve: Call;
    register: Call;
    totalEscrow: string;
  };
  sealAvailable: boolean;
  sealUnavailableReason: string | null;
  [key: string]: unknown;
}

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
      const pastedLength = state.data.clause.length;
      pasteNote =
        pastedLength > MAX_CLAUSE_CHARS
          ? `Using the ${pastedLength} characters you pasted, unchanged. That is over the ${MAX_CLAUSE_CHARS} character limit, so the agreement cannot be registered until you shorten it.`
          : `Using the ${pastedLength} characters you pasted, unchanged.`;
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
    const network = NETWORKS[selectedNetwork()].arc;
    const banner = el("div", { class: "banner", "data-tone": wallet.status === "connected" ? "live" : "warn" });
    banner.append(
      el("span", { class: "banner-title" }, wallet.status === "connected" ? "Your wallet" : "No wallet connected"),
      el(
        "span",
        {},
        wallet.status === "connected" && wallet.address
          ? isArc(wallet.chainId)
            ? `Connected on ${network.name} as ${wallet.address}. It defaults to the payer above, and this wallet pays the escrow itself.`
            : `Connected as ${wallet.address}, but on chain ${wallet.chainId ?? "?"}. Switch to ${network.name} (chain ${network.chainId}) before registering; the escrow settles there and nowhere else.`
          : `Connect a wallet on ${network.name}. A live agreement is funded by your own wallet on ${network.name}, never by a demo key.`,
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
      const switchButton = el("button", { type: "button", class: "btn" }, `Switch to ${network.name}`);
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
      el(
        "span",
        { class: "hint" },
        "Only a fingerprint of this text is committed on Arc. Whether the stored copy is a ciphertext is reported per artifact after the run: a demo agreement has no Seal policy object, so its evidence is stored as plaintext and says so.",
      ),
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
    amountField.append(
      fieldLabel("Escrow", selectedNetwork() === "mainnet" ? "max 0.05 USDC, real money" : "max 0.05 USDC, practice"),
      amount,
      presets,
      el("span", { class: "problem" }),
    );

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
        `The ${selectedNetwork() === "mainnet" ? "mainnet" : "testnet"} registration buys ${NETWORKS[selectedNetwork()].storage.epochLabel} of storage per epoch. The date above is part of the agreement text the juror reads, and it is not enforced by the contract on this build.`,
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
          ? `Your wallet approves and registers the terms, and ${data.amountUsdc} USDC moves from your own balance into escrow on ${NETWORKS[selectedNetwork()].arc.name}. The agreement then waits: the counterparty at ${data.payee || "the address above"} opens the link, reads this text, and signs. Nothing starts until they do.`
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

  /** The service answers refusals in lowercase fragments; make them a sentence without changing the fact. */
  const plainRefusal = (error: ApiError): string => {
    const sentence = error.message.replace(/^./, (first) => first.toUpperCase());
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
  };

  /** Seconds are the service's unit, not a person's. */
  const waitLabel = (seconds: number): string => {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return minutes === 1 ? "Try again in about a minute." : `Try again in about ${minutes} minutes.`;
  };

  const showRunState = (tone: "live" | "warn" | "bad", title: string, message: string): void => {
    if (!runBox) return;
    runBox.hidden = false;
    runBox.dataset.tone = tone;
    runBox.replaceChildren(el("span", { class: "banner-title" }, title), el("span", {}, message));
  };

  const failureMessage = (error: unknown): string =>
    error instanceof ApiError
      ? `${plainRefusal(error)}${error.retryAfterSeconds ? ` ${waitLabel(error.retryAfterSeconds)}` : ""}`
      : error instanceof Error
        ? error.message
        : String(error);

  /** The live path: the service drafts, the visitor's wallet approves and registers, and the chain pays. */
  const submitWithWallet = async (): Promise<void> => {
    const network = selectedNetwork();
    const arc = arcFor(network);
    const wallet = walletStore.get();
    const blocked = participationBlocked(wallet);
    if (blocked) {
      showRunState("warn", `Connect a wallet on ${arc.chainName}`, blocked);
      root.querySelector<HTMLElement>("[data-wallet-open]")?.click();
      return;
    }
    if (!wallet.address || !wallet.provider) return;
    if (!apiBaseFor(network)) {
      showRunState(
        "bad",
        `The ${network} service is not live yet`,
        `No agreement was created and no wallet was asked to sign. The site knows the ${network} chain, but no service for it is configured in this build.`,
      );
      return;
    }

    const wanted = BigInt(Math.round(Number(state.data.amountUsdc) * 1_000_000));
    const balance = await usdcBalanceOf(arc.rpc, NETWORKS[network].arc.usdc, wallet.address);
    if (balance === null) {
      showRunState(
        "warn",
        "USDC balance not readable",
        `The service could not read your USDC balance on ${arc.chainName}. Your wallet will still refuse a payment it cannot make; nothing is sent until you confirm there.`,
      );
    } else if (balance < wanted) {
      showRunState(
        "bad",
        "Your wallet cannot fund this escrow",
        `It holds ${formatUsdcUnits(balance)} USDC and the escrow is ${state.data.amountUsdc} USDC on ${arc.chainName}. No demo wallet stands in for you; top up the wallet or lower the escrow.`,
      );
      return;
    }

    busy = true;
    refresh();
    showRunState("live", "Drafting", "The service is building the registration. Your wallet signs next.");
    try {
      const dueMs = new Date(`${state.data.dueDate}T23:59:59Z`).getTime();
      const agreementEndDays = Math.max(1, Math.ceil((dueMs - Date.now()) / 86_400_000));
      const epochSeconds = NETWORKS[network].storage.epochSeconds;
      const termEpochs = Math.min(53, Math.max(1, Math.ceil((agreementEndDays * 86_400) / epochSeconds) + 1));
      const draft = await apiJson<DraftResult>(
        "/api/agreements/draft",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network,
            title: state.data.title,
            payer: wallet.address,
            contractor: state.data.payee,
            amounts: [state.data.amountUsdc],
            termEpochs,
            agreementEndDays,
            releaseOnApproval: true,
          }),
        },
        60_000,
      );

      showRunState(
        "live",
        "Approve the escrow",
        `Confirm the USDC approval in your wallet. The registry pulls ${state.data.amountUsdc} USDC only when the registration lands.`,
      );
      const approveHash = await sendCall(wallet.provider, wallet.address, draft.transactions.approve);
      const approval = await waitForReceipt(arc.rpc, approveHash);
      if (approval.status !== "success") throw new Error(`the USDC approval reverted (${approveHash})`);

      showRunState("live", "Register the clause", "The approval landed. Confirm the registration in your wallet.");
      const registerHash = await sendCall(wallet.provider, wallet.address, draft.transactions.register);
      const receipt = await waitForReceipt(arc.rpc, registerHash);
      if (receipt.status !== "success") throw new Error(`the registration reverted (${registerHash})`);

      await apiJson(
        `/api/agreements/${draft.agreementId}/registered`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ txHash: registerHash, chainId: arc.chainId }),
        },
        30_000,
      );

      rememberAgreement({
        agreementId: draft.agreementId,
        source: "wallet",
        runId: `wallet_${registerHash.slice(2, 14)}`,
        title: state.data.title || "Untitled agreement",
        templateId: state.data.templateId,
        amountUsdc: state.data.amountUsdc,
        settled: false,
        releasedUsdc: "0",
        refundedUsdc: "0",
        createdAt: new Date().toISOString(),
        awaitingAcceptance: true,
      });
      showRunState(
        "live",
        "Registered",
        `Your own wallet funded the escrow on ${arc.chainName}. Opening the agreement, which waits for the counterparty to sign.`,
      );
      // The demo view reads the run ledger, which a wallet registration is not in. The record lookup
      // reads the service and the chain directly, so it is the honest page for this agreement.
      location.href = withBase(`/app/viewer/?id=${draft.agreementId}`);
    } catch (error) {
      busy = false;
      refresh();
      showRunState(
        "bad",
        "The registration stopped",
        `${failureMessage(error)} No later step ran. ${draftNoteFor(network)}`,
      );
    }
  };

  const draftNoteFor = (network: string): string =>
    publicTokenFor(network === "mainnet" ? "mainnet" : "testnet")
      ? "Nothing was recorded from a failure."
      : "This site build has no public drafting token, so the service refused the draft; set PUBLIC_API_TOKEN and rebuild the site.";

  const submit = async (): Promise<void> => {
    if (busy) return;

    if (live) {
      const network = selectedNetwork();
      const token = publicTokenFor(network);
      // Testnet has a working server-funded demo; without a drafting token this build keeps it, and says
      // so. Mainnet never falls back to a demo wallet: the visitor's wallet is the only payer.
      if (network === "testnet" && !token) {
        await submitDemo(network);
        return;
      }
      await submitWithWallet();
      return;
    }

    await submitDemo(selectedNetwork());
  };

  /** The demo runner: testnet only, server-held capped keys, and labelled as such by every surface. */
  const submitDemo = async (network: "testnet" | "mainnet"): Promise<void> => {
    if (network !== "testnet") {
      showRunState(
        "bad",
        "No demo on mainnet",
        "A mainnet agreement is paid by your own wallet. There is no server-held key that funds a mainnet clause.",
      );
      return;
    }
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
        ? "This build has no drafting token, so the testnet demo's funded payer registers the terms and escrows the money. When it lands, the agreement opens and shows who must sign."
        : "Registering the agreement, funding the escrow, pinning its documents, then the counterparty signs, the evidence is graded and the escrow settles. Each step is reported as it lands.",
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
        source: "demo",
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
      showRunState(
        "bad",
        "The run stopped",
        `${failureMessage(error)} No later step ran. The agreement view would show the step that failed; here nothing was recorded, so there is nothing to open.`,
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

  // Say it before the visitor fills five steps: a mainnet website without a mainnet service can show
  // the flow but cannot create an agreement, and nothing here will quietly use the testnet one.
  const network = selectedNetwork();
  if (network === "mainnet" && !apiBaseFor("mainnet")) {
    showRunState(
      "warn",
      "No mainnet service is configured in this build",
      "You can read the flow and the numbers below, but registration will not run and no wallet will be asked to sign. The testnet service is live; switch back in the top bar to create an agreement today.",
    );
  } else if (network === "mainnet") {
    showRunState(
      "live",
      "Mainnet: your wallet pays",
      "The escrow comes from your own wallet in real USDC. There is no faucet and no demo wallet. Seal stays on Sui testnet for now; the clause and the ciphertext are on Arc and Walrus mainnet.",
    );
  }
}
