/**
 * The recorded demo player.
 *
 * It prefers the service's own record of this run and falls back to the committed constants when the
 * service no longer holds it. The chip on the frame always says which one is on screen.
 */
import { apiJson } from "../lib/api";
import { readRegistry } from "../lib/registry";
import {
  RECORDED_RUN,
  type WatchFact,
  type WatchFrame,
  type WatchRun,
  splitPercent,
  watchFrames,
  watchRunFromApi,
} from "../content/watch-demo";
import {
  type PlaybackState,
  frameLabel,
  initialPlayback,
  playbackReducer,
} from "../lib/playback";

const FRAME_MS = 3_400;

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

const reducedMotion = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function factRow(fact: WatchFact): HTMLElement {
  const row = el("div", { class: "fact", "data-kind": fact.kind });
  row.append(el("dt", {}, fact.label));
  const value = el("dd");
  if (fact.href && fact.kind === "tx") {
    const link = el("a", { href: fact.href, target: "_blank", rel: "noreferrer" });
    link.textContent = fact.value;
    link.className = "mono";
    value.append(link);
  } else if (fact.href) {
    const link = el("a", { href: fact.href, target: "_blank", rel: "noreferrer" });
    link.textContent = fact.value;
    value.append(link);
  } else {
    value.textContent = fact.value;
  }
  if (fact.note) value.append(el("span", { class: "fact-note" }, fact.note));
  row.append(value);
  return row;
}

function frameNodes(frame: WatchFrame, run: WatchRun, index: number, total: number): Node[] {
  const kicker = el("div", { class: "frame-kicker" });
  const actor = el("span", { class: "actor-badge", "data-role": frame.actorRole }, frame.actor);
  const status =
    frame.status === "pending"
      ? "pending"
      : frame.status === "partial"
        ? "partly recorded"
        : "recorded";
  kicker.append(actor, el("span", {}, `${index + 1} of ${total} · ${status}`));

  const facts = el("dl", { class: "facts" });
  for (const fact of frame.facts) facts.append(factRow(fact));

  const nodes: Node[] = [
    kicker,
    el("h2", { class: "frame-title" }, frame.title),
    el("p", { class: "frame-copy" }, frame.narration),
    el("div", { class: "frame-anim", "aria-hidden": "true" }, el("i")),
    facts,
  ];

  if (frame.id === "juror" && run.verdict) {
    const cites = el("ul", { class: "cites" });
    for (const citation of run.verdict.citations) {
      const item = el("li", { class: "cite" });
      item.append(el("span", { class: "cite-ref" }, citation.ref), document.createTextNode(`"${citation.excerpt}"`));
      cites.append(item);
    }
    if (run.verdict.citations.length > 0) {
      const wrap = el("div", {});
      wrap.append(el("p", { class: "card-title" }, "What the juror quoted"), cites);
      nodes.push(wrap);
    }
  }

  if (frame.id === "settle") {
    const percent = splitPercent(run.releaseBps);
    const split = el("div", { class: "split" });
    const bar = el("div", { class: "split-bar", "aria-hidden": "true" });
    bar.append(el("i", { style: `width:${percent.released}%` }), el("i", { style: `width:${percent.refunded}%` }));
    const legend = el("div", { class: "split-legend" });
    legend.append(
      el("span", {}, `${run.releasedUsdc} USDC to the payee`),
      el("span", {}, `${run.refundedUsdc} USDC to the payer`),
    );
    split.append(bar, legend);
    nodes.push(split);
  }

  return nodes;
}

export async function mountWatch(root: HTMLElement): Promise<void> {
  const frameBox = root.querySelector<HTMLElement>("[data-frame]");
  const rail = root.querySelector<HTMLElement>("[data-rail]");
  const count = root.querySelector<HTMLElement>("[data-count]");
  const playButton = root.querySelector<HTMLButtonElement>("[data-play]");
  const prevButton = root.querySelector<HTMLButtonElement>("[data-prev]");
  const nextButton = root.querySelector<HTMLButtonElement>("[data-next]");
  const screen = root.querySelector<HTMLElement>("[data-screen]");
  const sourceChip = root.querySelector<HTMLElement>("[data-source-chip]");
  const sourceNote = root.querySelector<HTMLElement>("[data-source-note]");
  const agreementId = root.dataset.agreementId ?? RECORDED_RUN.agreementId;
  if (!frameBox || !rail) return;

  let run: WatchRun = RECORDED_RUN;
  try {
    const live = await apiJson<Parameters<typeof watchRunFromApi>[0]>(
      `/api/demo/agreements/${agreementId}`,
      undefined,
      9_000,
    );
    if (live?.agreementId) run = watchRunFromApi(live);
  } catch {
    // The committed record is the honest fallback, and the chip below says so.
  }

  const frames = watchFrames(run);
  const total = frames.length;
  let state = initialPlayback();
  let timer: number | null = null;

  if (sourceChip) {
    sourceChip.textContent = run.source === "service" ? "read from the service" : "committed record";
    sourceChip.dataset.tone = run.source === "service" ? "live" : "sim";
  }
  if (sourceNote && run.source === "committed") {
    sourceNote.textContent =
      "The service no longer holds this run in its recent ledger, so the playback uses the committed record of the settlement above: the payout, the split, the verdict hash and the settlement transaction. A phase whose transaction was never published says so.";
  }

  // The record names the registry it ran on. Say so if the service has since moved, rather than let a
  // reader assume the address below is still the live one.
  const registry = await readRegistry();
  if (sourceNote && registry.source === "api" && registry.address.toLowerCase() !== run.registry.toLowerCase()) {
    sourceNote.textContent = `${sourceNote.textContent} The service now reports ${registry.address} as its registry, so this record is from an earlier deployment.`;
  }

  const paintRail = (): void => {
    rail.replaceChildren(
      ...frames.map((frame, index) => {
        const button = el("button", {
          type: "button",
          "aria-current": index === state.index ? "true" : "false",
        });
        const dot = el("i", { class: "step-dot", "data-state": frame.status === "pending" ? "pending" : frame.status === "partial" ? "pending" : "done" });
        dot.style.display = "inline-block";
        button.append(el("span", { class: "rail-n" }, String(index + 1)), el("span", {}, frame.verb), dot);
        button.addEventListener("click", () => {
          state = playbackReducer(state, { type: "select", index }, total);
          sync();
        });
        return el("li", {}, button);
      }),
    );
  };

  const paint = (): void => {
    const frame = frames[state.index];
    if (!frame) return;
    frameBox.replaceChildren(...frameNodes(frame, run, state.index, total));
    if (count) count.textContent = frameLabel(state, total);
    if (playButton) {
      playButton.textContent = state.playing ? "Pause" : state.done ? "Replay" : "Play";
      playButton.setAttribute("aria-pressed", String(state.playing));
      playButton.dataset.mode = state.playing ? "pause" : state.done ? "replay" : "play";
    }
    if (prevButton) prevButton.disabled = state.index === 0;
    if (nextButton) nextButton.disabled = state.index === total - 1;
    if (screen) screen.dataset.playing = String(state.playing);
    paintRail();
  };

  const stopTimer = (): void => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
  };

  const startTimer = (): void => {
    stopTimer();
    timer = window.setInterval(() => {
      state = playbackReducer(state, { type: "advance" }, total);
      if (!state.playing) stopTimer();
      paint();
    }, FRAME_MS);
  };

  const sync = (): void => {
    if (state.playing) startTimer();
    else stopTimer();
    paint();
  };

  const togglePlay = (): void => {
    state = playbackReducer(state, { type: state.playing ? "pause" : "play" }, total);
    sync();
  };

  playButton?.addEventListener("click", togglePlay);
  prevButton?.addEventListener("click", () => {
    state = playbackReducer(state, { type: "prev" }, total);
    sync();
  });
  nextButton?.addEventListener("click", () => {
    state = playbackReducer(state, { type: "next" }, total);
    sync();
  });

  document.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.key === "ArrowRight") {
      state = playbackReducer(state, { type: "next" }, total);
      sync();
    } else if (event.key === "ArrowLeft") {
      state = playbackReducer(state, { type: "prev" }, total);
      sync();
    } else if (event.key === " ") {
      event.preventDefault();
      togglePlay();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.playing) {
      state = playbackReducer(state, { type: "pause" }, total);
      sync();
    }
  });

  paint();

  // The recording starts on its own unless the visitor asked for less motion.
  if (!reducedMotion()) {
    window.setTimeout(() => {
      if (state.index === 0 && !state.playing) {
        state = playbackReducer(state, { type: "play" }, total);
        sync();
      }
    }, 900);
  }
}
