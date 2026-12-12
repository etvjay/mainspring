/**
 * The guided settlement: one controller for the rail, the panels, the play state and the live check.
 *
 * The markup ships every step for both agreements, so with JavaScript off the first step of the
 * flagship agreement still reads. This only decides what is shown, and then asks the service and the
 * chain whether the committed values are still what they say they are.
 */
import { AGREEMENTS } from "../content/settled";
import { getHealth, getReceipt, setBadge, verifyAgreement } from "./app-record";

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function mountDemo(root: HTMLElement): void {
  const railButtons = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-step-target]"));
  const switchButtons = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-pick]"));
  const summaries = Array.from(root.querySelectorAll<HTMLElement>("[data-summary-group]"));
  const groups = Array.from(root.querySelectorAll<HTMLElement>(".demo-group"));
  const badge = root.querySelector<HTMLElement>("[data-live-badge]");
  const total = railButtons.length;

  let agreementIndex = 0;
  let stepIndex = 0;
  let playTimer: number | null = null;

  const groupsFor = (index: number): HTMLElement[] =>
    groups.filter((group) => group.dataset.group === String(index));

  const panelsFor = (index: number): HTMLElement[] =>
    groupsFor(index).flatMap((group) => Array.from(group.querySelectorAll<HTMLElement>("[data-panel]")));

  const fireStrip = (panel: HTMLElement): void => {
    const strip = panel.querySelector<HTMLElement>("[data-strip]");
    if (!strip) return;
    strip.dataset.firing = "false";
    // Force a reflow so the same animation can play again when a step is revisited.
    void strip.offsetWidth;
    strip.dataset.firing = "true";
    window.setTimeout(() => {
      strip.dataset.firing = "false";
    }, 1100);
  };

  const showStep = (index: number, fire = true): void => {
    stepIndex = Math.max(0, Math.min(total - 1, index));
    railButtons.forEach((button, i) => {
      button.dataset.lit = i <= stepIndex ? "true" : "false";
      if (i === stepIndex) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    panelsFor(agreementIndex).forEach((panel) => {
      const active = Number(panel.dataset.panel) === stepIndex;
      panel.classList.toggle("is-active", active);
      if (active && fire) fireStrip(panel);
    });
  };

  const showAgreement = (index: number): void => {
    agreementIndex = index;
    groups.forEach((group) => {
      group.dataset.active = group.dataset.group === String(index) ? "true" : "false";
    });
    switchButtons.forEach((button, i) => {
      button.setAttribute("aria-pressed", i === index ? "true" : "false");
    });
    summaries.forEach((summary, i) => {
      summary.hidden = i !== index;
    });
    showStep(stepIndex);
    void checkAgreement();
  };

  const stopPlay = (): void => {
    if (playTimer !== null) {
      window.clearInterval(playTimer);
      playTimer = null;
    }
    root.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((button) => {
      button.setAttribute("aria-pressed", "false");
      button.textContent = "Play";
    });
  };

  const togglePlay = (): void => {
    if (playTimer !== null) {
      stopPlay();
      return;
    }
    if (stepIndex >= total - 1) showStep(0);
    root.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((button) => {
      button.setAttribute("aria-pressed", "true");
      button.textContent = "Pause";
    });
    playTimer = window.setInterval(() => {
      if (stepIndex >= total - 1) {
        stopPlay();
        return;
      }
      showStep(stepIndex + 1);
    }, 3000);
  };

  const describeWriteback = async (index: number): Promise<void> => {
    const agreement = AGREEMENTS[index];
    const target = groupsFor(index)
      .map((group) => group.querySelector<HTMLElement>("[data-store-status]"))
      .find((el): el is HTMLElement => el !== null);
    if (!agreement || !target) return;
    target.innerHTML = `<span class="callout-tag">Write-back</span> Reading the receipt and the service…`;
    try {
      const [receipt, health] = await Promise.all([
        getReceipt(agreement.receiptEventId),
        getHealth().catch(() => null),
      ]);
      const pending = health?.subscriber?.pendingWritebacks ?? null;
      const lastError = health?.subscriber?.lastError ?? null;
      if (receipt.writeback?.blobId) {
        target.classList.remove("callout--outage");
        target.innerHTML =
          `<span class="callout-tag">Written back</span> The receipt blob <span class="mono">${escapeHtml(receipt.writeback.blobId)}</span> ` +
          `is on Walrus, retained to epoch ${receipt.writeback.endEpoch}.`;
        return;
      }
      target.innerHTML =
        `<span class="callout-tag">Write-back pending</span> The receipt event is in the chain, but its Walrus blob ` +
        `was never written back. The service reports <span class="mono">${escapeHtml(lastError ?? "no write-back recorded")}</span>` +
        `${pending === null ? "" : ` and ${pending} receipt${pending === 1 ? "" : "s"} waiting on retry`}. ` +
        `The settlement itself is not affected: money moved on Arc.`;
    } catch (error) {
      target.innerHTML =
        `<span class="callout-tag">Write-back</span> Could not read the receipt right now ` +
        `(<span class="mono">${escapeHtml(error instanceof Error ? error.message : String(error))}</span>). ` +
        `The receipt event itself is appended; only its storage copy is in question.`;
    }
  };

  const checkAgreement = async (): Promise<void> => {
    const agreement = AGREEMENTS[agreementIndex];
    if (!agreement) return;
    if (badge) {
      badge.textContent = "checking the chain…";
      badge.dataset.state = "fallback";
    }
    const verification = await verifyAgreement(agreement);
    setBadge(badge, verification);

    const eventsBadge = groupsFor(agreementIndex)
      .map((group) => group.querySelector<HTMLElement>("[data-events-badge]"))
      .find((el): el is HTMLElement => el !== null);
    if (eventsBadge) {
      if (verification.events) {
        eventsBadge.textContent = `${verification.events.count} envelopes · links ${verification.events.verified ? "verified" : "not verified"}`;
        eventsBadge.dataset.state = verification.events.verified ? "live" : "fallback";
      } else {
        eventsBadge.textContent = "event chain · not re-read";
      }
    }

    void describeWriteback(agreementIndex);
  };

  railButtons.forEach((button, index) => {
    button.addEventListener("click", () => {
      stopPlay();
      showStep(index);
    });
  });

  switchButtons.forEach((button, index) => {
    button.addEventListener("click", () => {
      stopPlay();
      showAgreement(index);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      stopPlay();
      const direction = button.dataset.nav === "next" ? 1 : -1;
      showStep(stepIndex + direction);
      const activePanel = panelsFor(agreementIndex).find((panel) => panel.classList.contains("is-active"));
      activePanel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((button) => {
    button.addEventListener("click", togglePlay);
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if (event.key === "ArrowRight") {
      stopPlay();
      showStep(stepIndex + 1);
    } else if (event.key === "ArrowLeft") {
      stopPlay();
      showStep(stepIndex - 1);
    }
  });

  const requested = Number(new URLSearchParams(window.location.search).get("step") ?? "");
  if (Number.isInteger(requested) && requested >= 1 && requested <= total) {
    showStep(requested - 1, false);
  }
  void checkAgreement();
}
