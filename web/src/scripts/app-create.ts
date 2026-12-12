/**
 * The create-and-settle controller.
 *
 * One request starts a real run; the response is the script. This file only decides what is lit, so
 * the story in the markup is the same story a reader gets with JavaScript off — the run just fills in
 * the transaction hashes and ends on the split.
 */
import { API_BASE, explorerTx } from "../content/settled";

interface DemoStep {
  step: string;
  actor: string;
  status: "done" | "pending";
  title: string;
  detail: string;
  txHash?: string;
  data?: Record<string, unknown>;
}

interface DemoResult {
  ok: true;
  runId: string;
  chainId: number;
  registry: string;
  agreementId: string;
  evidenceHash: string;
  policyHash: string;
  escrowUsdc: string;
  releaseBps: number;
  split: { releasedUsdc: string; refundedUsdc: string };
  verdict: {
    decision: string;
    releaseBps: number;
    rationale: string;
    citations: Array<{ ref: string; excerpt: string }>;
    model: string;
    promptVersion: string;
  };
  verdictHash: string;
  eventId: string;
  settled: boolean;
  steps: DemoStep[];
  pending: Array<{ step: string; reason: string }>;
  durationMs: number;
}

const STEP_MS = 1900;

const short = (value: string): string =>
  value.length <= 18 ? value : `${value.slice(0, 10)}…${value.slice(-6)}`;

const money = (value: string): string => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return `${value} USDC`;
  const [whole, cents = ""] = amount
    .toFixed(6)
    .replace(/0+$/, "")
    .replace(/\.$/, "")
    .split(".");
  return `${whole}.${cents.padEnd(2, "0")} USDC`;
};

const reducedMotion = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const row = (label: string, value: string, href?: string): HTMLElement => {
  const line = document.createElement("span");
  const key = document.createElement("b");
  key.textContent = label;
  line.append(key);
  if (href) {
    const link = document.createElement("a");
    link.className = "field-link mono";
    link.href = href;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = value;
    line.append(link);
  } else {
    const text = document.createElement("span");
    text.className = "mono";
    text.textContent = value;
    line.append(text);
  }
  return line;
};

export function mountCreate(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>("[data-create-form]");
  const clauseInput = root.querySelector<HTMLTextAreaElement>("[data-clause]");
  const evidenceInput = root.querySelector<HTMLTextAreaElement>("[data-evidence]");
  const runButton = root.querySelector<HTMLButtonElement>("[data-run]");
  const errorLine = root.querySelector<HTMLElement>("[data-error]");
  const settle = root.querySelector<HTMLElement>("[data-settle]");
  const stepsList = root.querySelector<HTMLElement>("[data-steps]");
  const progress = root.querySelector<HTMLElement>("[data-progress]");
  const badge = root.querySelector<HTMLElement>("[data-run-badge]");
  const kicker = root.querySelector<HTMLElement>("[data-kicker]");
  const title = root.querySelector<HTMLElement>("[data-settle-title]");
  const backButton = root.querySelector<HTMLButtonElement>("[data-back]");
  const nextButton = root.querySelector<HTMLButtonElement>("[data-next]");
  const skipButton = root.querySelector<HTMLButtonElement>("[data-skip]");
  const resultPanel = root.querySelector<HTMLElement>("[data-result]");
  const againButton = root.querySelector<HTMLButtonElement>("[data-again]");

  if (!form || !settle || !stepsList || !runButton) return;

  const stepItems = Array.from(stepsList.querySelectorAll<HTMLElement>("[data-step]"));
  const progressBars = Array.from(progress?.querySelectorAll<HTMLElement>("i") ?? []);
  const total = stepItems.length;

  let result: DemoResult | null = null;
  let current = 0;
  let timer: number | null = null;
  let running = false;

  settle.dataset.phase = "story";

  // A textarea that cuts off its own prefilled example teaches the wrong lesson: grow to fit, then
  // scroll only past a generous ceiling.
  const autosize = (input: HTMLTextAreaElement): void => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight + 2, 460)}px`;
  };
  // Native `field-sizing` handles the growth; this is the fallback for engines without it.
  const nativeSizing = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  if (!nativeSizing) {
    for (const input of [clauseInput, evidenceInput]) {
      if (!input) continue;
      autosize(input);
      input.addEventListener("input", () => autosize(input));
    }
    window.addEventListener("resize", () => {
      if (clauseInput) autosize(clauseInput);
      if (evidenceInput) autosize(evidenceInput);
    });
  }

  const stopTimer = (): void => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const setError = (message: string | null, tone: "error" | "info" = "error"): void => {
    if (!errorLine) return;
    if (!message) {
      errorLine.hidden = true;
      errorLine.textContent = "";
      return;
    }
    errorLine.hidden = false;
    errorLine.dataset.tone = tone;
    errorLine.textContent = message;
  };

  const factsFor = (step: DemoStep): Array<{ label: string; value: string; href?: string }> => {
    if (!result) return [];
    const rows: Array<{ label: string; value: string; href?: string }> = [];
    const tx = step.txHash ? { label: "Transaction", value: short(step.txHash), href: explorerTx(step.txHash) } : null;
    switch (step.step) {
      case "register":
        rows.push({ label: "Escrow", value: money(result.escrowUsdc) });
        if (tx) rows.push(tx);
        break;
      case "open":
        if (tx) rows.push(tx);
        break;
      case "submit":
        rows.push({ label: "Evidence hash", value: short(result.evidenceHash) });
        if (tx) rows.push(tx);
        break;
      case "store":
        rows.push({ label: "Status", value: "pending" });
        break;
      case "verdict":
        rows.push({ label: "Share", value: `${(result.releaseBps / 100).toFixed(0)}% released` });
        rows.push({ label: "Verdict hash", value: short(result.verdictHash) });
        break;
      case "sign":
        rows.push({ label: "Signed by", value: short(String((step.data?.expectedSigner as string) ?? "")) });
        break;
      case "settle":
        rows.push({ label: "Released", value: `${money(result.split.releasedUsdc)} → payee` });
        rows.push({ label: "Returned", value: `${money(result.split.refundedUsdc)} → payer` });
        if (tx) rows.push(tx);
        break;
      default:
        if (tx) rows.push(tx);
    }
    return rows;
  };

  const paintFacts = (): void => {
    result?.steps.forEach((step) => {
      const item = stepItems.find((el) => el.dataset.step === step.step);
      const facts = item?.querySelector<HTMLElement>("[data-facts]");
      const flag = item?.querySelector<HTMLElement>("[data-flag]");
      if (!item || !facts) return;
      const rows = factsFor(step);
      facts.replaceChildren(...rows.map((entry) => row(entry.label, entry.value, entry.href)));
      facts.hidden = rows.length === 0;
      if (flag) {
        flag.textContent = step.status === "pending" ? "pending" : "";
        flag.dataset.tone = step.status === "pending" ? "pending" : "";
      }
    });
  };

  const showResult = (): void => {
    if (!result || !resultPanel) return;
    const { releasedUsdc, refundedUsdc } = result.split;
    const releasedUnits = Math.round(Number(releasedUsdc) * 1_000_000);
    const refundedUnits = Math.round(Number(refundedUsdc) * 1_000_000);
    const totalUnits = releasedUnits + refundedUnits || 1;

    const setText = (selector: string, text: string): void => {
      const node = resultPanel.querySelector<HTMLElement>(selector);
      if (node) node.textContent = text;
    };
    setText("[data-released-bps]", `${(result.releaseBps / 100).toFixed(0)}%`);
    setText("[data-refunded-bps]", `${((10_000 - result.releaseBps) / 100).toFixed(0)}%`);
    setText("[data-released-usdc]", money(releasedUsdc));
    setText("[data-refunded-usdc]", money(refundedUsdc));
    setText("[data-rationale]", result.verdict.rationale);

    const releasedBar = resultPanel.querySelector<HTMLElement>("[data-released-width]");
    const refundedBar = resultPanel.querySelector<HTMLElement>("[data-refunded-width]");
    if (releasedBar) releasedBar.style.width = `${(releasedUnits / totalUnits) * 100}%`;
    if (refundedBar) refundedBar.style.width = `${(refundedUnits / totalUnits) * 100}%`;

    const citations = resultPanel.querySelector<HTMLElement>("[data-citations]");
    if (citations) {
      citations.replaceChildren(
        ...result.verdict.citations.map((citation) => {
          const item = document.createElement("li");
          item.textContent = `“${citation.excerpt}” — ${citation.ref}`;
          return item;
        }),
      );
    }

    const lines = resultPanel.querySelector<HTMLElement>("[data-record-lines]");
    if (lines) {
      const settleStep = result.steps.find((step) => step.step === "settle");
      const claims = (settleStep?.data?.claims as Array<{ actor: string; txHash?: string; error?: string }>) ?? [];
      const rows = [
        row("Settlement", short(settleStep?.txHash ?? "—"), settleStep?.txHash ? explorerTx(settleStep.txHash) : undefined),
        row("Agreement", short(result.agreementId)),
        row("Evidence hash", short(result.evidenceHash)),
        row("Verdict hash", short(result.verdictHash)),
        row("Registry", short(result.registry)),
      ];
      for (const claim of claims) {
        rows.push(
          row(
            claim.txHash ? `Claimed · ${claim.actor}` : `Claim failed · ${claim.actor}`,
            claim.txHash ? short(claim.txHash) : (claim.error ?? "pending withdrawal"),
            claim.txHash ? explorerTx(claim.txHash) : undefined,
          ),
        );
      }
      lines.replaceChildren(...rows);
    }

    resultPanel.hidden = false;
    if (badge) {
      badge.textContent = result.settled ? "settled on Arc" : "refused, nothing paid";
      badge.dataset.state = result.settled ? "live" : "fallback";
    }
    if (title) {
      title.textContent = result.settled ? "It settled, start to finish." : "The juror refused this proof.";
    }
  };

  const show = (index: number, animate = true): void => {
    current = Math.max(0, Math.min(total - 1, index));
    stepItems.forEach((item, i) => {
      const state = i < current ? "done" : i === current ? "active" : "idle";
      if (item.dataset.state !== state) item.dataset.state = state;
    });
    progressBars.forEach((bar, i) => {
      bar.dataset.on = i <= current ? "true" : "false";
    });
    progress?.setAttribute("aria-valuenow", String(current + 1));
    if (backButton) backButton.disabled = current === 0;
    if (nextButton) nextButton.disabled = current >= total - 1;
    if (skipButton) skipButton.hidden = current >= total - 1;
    if (animate && !reducedMotion()) {
      stepItems[current]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    if (current >= total - 1) showResult();
  };

  const play = (): void => {
    stopTimer();
    if (current >= total - 1) return;
    timer = window.setTimeout(() => {
      show(current + 1);
      play();
    }, STEP_MS);
  };

  const startPlayback = (): void => {
    settle.dataset.phase = "run";
    if (reducedMotion()) {
      stepItems.forEach((item) => {
        item.dataset.state = "done";
      });
      progressBars.forEach((bar) => {
        bar.dataset.on = "true";
      });
      progress?.setAttribute("aria-valuenow", String(total));
      if (backButton) backButton.disabled = false;
      if (nextButton) nextButton.disabled = true;
      if (skipButton) skipButton.hidden = true;
      showResult();
      return;
    }
    show(0, false);
    play();
  };

  backButton?.addEventListener("click", () => {
    stopTimer();
    show(current - 1);
  });
  nextButton?.addEventListener("click", () => {
    stopTimer();
    show(current + 1);
  });
  skipButton?.addEventListener("click", () => {
    stopTimer();
    show(total - 1);
  });

  againButton?.addEventListener("click", () => {
    stopTimer();
    result = null;
    settle.dataset.phase = "story";

  // A textarea that cuts off its own prefilled example teaches the wrong lesson: grow to fit, then
  // scroll only past a generous ceiling.
  const autosize = (input: HTMLTextAreaElement): void => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight + 2, 460)}px`;
  };
  // Native `field-sizing` handles the growth; this is the fallback for engines without it.
  const nativeSizing = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  if (!nativeSizing) {
    for (const input of [clauseInput, evidenceInput]) {
      if (!input) continue;
      autosize(input);
      input.addEventListener("input", () => autosize(input));
    }
    window.addEventListener("resize", () => {
      if (clauseInput) autosize(clauseInput);
      if (evidenceInput) autosize(evidenceInput);
    });
  }
    if (resultPanel) resultPanel.hidden = true;
    stepItems.forEach((item, i) => {
      item.dataset.state = i === 0 ? "active" : "idle";
      const facts = item.querySelector<HTMLElement>("[data-facts]");
      if (facts) {
        facts.replaceChildren();
        facts.hidden = true;
      }
      const flag = item.querySelector<HTMLElement>("[data-flag]");
      if (flag) flag.textContent = "";
    });
    progressBars.forEach((bar) => {
      bar.dataset.on = "false";
    });
    if (badge) {
      badge.textContent = "not run yet";
      badge.dataset.state = "fallback";
    }
    if (title) title.textContent = "What happens when you run it";
    if (kicker) kicker.textContent = "The seven moves";
    setError(null);
    form.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
    clauseInput?.focus({ preventScroll: true });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (running) return;

    const clause = clauseInput?.value.trim() ?? "";
    const evidence = evidenceInput?.value.trim() ?? "";
    if (clause.length < 10) {
      setError("The clause needs a sentence or two: at least 10 characters.");
      clauseInput?.focus();
      return;
    }
    if (evidence.length < 5) {
      setError("Add the evidence the juror should read.");
      evidenceInput?.focus();
      return;
    }

    const amount = Number(form.querySelector<HTMLInputElement>("input[name=amount]:checked")?.value ?? "0.02");
    running = true;
    stopTimer();
    setError("Starting the run: escrow, proof, verdict, signature, settlement. About twenty seconds.", "info");
    runButton.disabled = true;
    runButton.textContent = "Running…";
    if (resultPanel) resultPanel.hidden = true;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 150_000);

    void fetch(`${API_BASE}/api/demo/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clause, evidence, releaseAmountUsdc: amount }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          const message = typeof payload.error === "string" ? payload.error : `the service answered ${response.status}`;
          const retry = typeof payload.retryAfterSeconds === "number" ? ` Try again in ${payload.retryAfterSeconds}s.` : "";
          throw new Error(`${message}.${retry}`);
        }
        return payload as unknown as DemoResult;
      })
      .then((payload) => {
        window.clearTimeout(timeout);
        result = payload;
        setError(null);
        if (kicker) kicker.textContent = `Run ${payload.runId} · ${payload.chainId} · ${(payload.durationMs / 1000).toFixed(1)}s`;
        if (badge) {
          badge.textContent = "playing it back";
          badge.dataset.state = "sim";
        }
        if (title) title.textContent = "Settling…";
        paintFacts();
        settle.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
        startPlayback();
      })
      .catch((error: unknown) => {
        window.clearTimeout(timeout);
        const aborted = error instanceof DOMException && error.name === "AbortError";
        setError(
          aborted
            ? "The run took longer than expected and was stopped. Nothing after the failed step was signed; check the service health and try once more."
            : error instanceof Error
              ? error.message
              : String(error),
        );
        settle.dataset.phase = "story";

  // A textarea that cuts off its own prefilled example teaches the wrong lesson: grow to fit, then
  // scroll only past a generous ceiling.
  const autosize = (input: HTMLTextAreaElement): void => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight + 2, 460)}px`;
  };
  // Native `field-sizing` handles the growth; this is the fallback for engines without it.
  const nativeSizing = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  if (!nativeSizing) {
    for (const input of [clauseInput, evidenceInput]) {
      if (!input) continue;
      autosize(input);
      input.addEventListener("input", () => autosize(input));
    }
    window.addEventListener("resize", () => {
      if (clauseInput) autosize(clauseInput);
      if (evidenceInput) autosize(evidenceInput);
    });
  }
      })
      .finally(() => {
        running = false;
        runButton.disabled = false;
        runButton.replaceChildren(document.createTextNode("Run it "));
        const arrow = document.createElement("span");
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "→";
        runButton.append(arrow);
      });
  });
}
