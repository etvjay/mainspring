/**
 * The motion engine recovered from walrus.xyz (handoffs/ui-ref/walrus-re-spec.md §3).
 *
 * Two things it does:
 *  1. A declarative reveal DSL — `data-animate`, `data-animate-chain`, `data-animate-standalone`.
 *  2. Scroll plumbing — Lenis 1.3 (fine pointers only), ScrollTrigger, `data-parallax-scroll`.
 *
 * Every reveal fires once (`toggleActions: "play none none none"`), so nothing flickers back
 * to hidden when the reader scrolls up.
 */
import gsap from "gsap";
import ScrollTrigger from "gsap/ScrollTrigger";
import Lenis from "lenis";
import Splitting from "splitting";

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

type PresetName =
  | "blur-reveal"
  | "blur-rise"
  | "fade-up"
  | "fade-down"
  | "fade-in"
  | "scale-in"
  | "slide-left"
  | "slide-right";

type Preset = {
  from: gsap.TweenVars;
  to: gsap.TweenVars;
  duration: number;
  ease: string;
  stagger?: number;
  split?: boolean;
};

const PRESETS: Record<PresetName, Preset> = {
  "blur-reveal": {
    from: { opacity: 0, filter: "blur(20px)", y: 20 },
    to: { opacity: 1, filter: "blur(0px)", y: 0 },
    duration: 1.2,
    ease: "power2.out",
    stagger: 0.03,
    split: true,
  },
  "blur-rise": {
    from: { opacity: 0, filter: "blur(24px)", y: 60 },
    to: { opacity: 1, filter: "blur(0px)", y: 0 },
    duration: 1.4,
    ease: "power2.out",
  },
  "fade-up": { from: { opacity: 0, y: 30 }, to: { opacity: 1, y: 0 }, duration: 1, ease: "power2.out" },
  "fade-down": { from: { opacity: 0, y: -30 }, to: { opacity: 1, y: 0 }, duration: 1, ease: "power2.out" },
  "fade-in": { from: { opacity: 0 }, to: { opacity: 1 }, duration: 1, ease: "power2.out" },
  "scale-in": { from: { opacity: 0, scale: 0.8 }, to: { opacity: 1, scale: 1 }, duration: 0.8, ease: "back.out(1.7)" },
  "slide-left": { from: { opacity: 0, x: -50 }, to: { opacity: 1, x: 0 }, duration: 1, ease: "power2.out" },
  "slide-right": { from: { opacity: 0, x: 50 }, to: { opacity: 1, x: 0 }, duration: 1, ease: "power2.out" },
};

const FALLBACK_PARALLAX = [0.3, 0.5, 0.7, 0.4, 0.6];

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarsePointer = window.matchMedia("(pointer: coarse)").matches;

function parseParams(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function splitChars(el: HTMLElement): HTMLElement[] {
  if (!el.querySelector(".char")) {
    Splitting({ target: [el], by: "chars" });
    el.classList.add("splitting");
  }
  return Array.from(el.querySelectorAll<HTMLElement>(".char"));
}

/** Adds one preset to a timeline at `position`; returns the position after it lands. */
function addReveal(
  tl: gsap.core.Timeline,
  position: number,
  el: HTMLElement,
  name: PresetName,
  params: Record<string, unknown>,
): number {
  const preset = PRESETS[name];
  const duration = Number(params.duration ?? preset.duration);
  const ease = String(params.ease ?? preset.ease);
  const from = { ...preset.from } as gsap.TweenVars;
  const to = { ...preset.to } as gsap.TweenVars;

  if (preset.split) {
    const chars = splitChars(el);
    if (!chars.length) return position + duration;
    const stagger = Number(params.stagger ?? preset.stagger ?? 0);
    tl.fromTo(
      chars,
      from,
      { ...to, duration, ease, stagger, clearProps: "filter,will-change" },
      position,
    );
    return position + duration + (chars.length - 1) * stagger;
  }

  tl.fromTo(el, from, { ...to, duration, ease, clearProps: "filter,will-change" }, position);
  return position + duration;
}

function buildChain(container: HTMLElement): void {
  const children = Array.from(container.querySelectorAll<HTMLElement>("[data-animate]")).filter(
    (el) => !el.hasAttribute("data-animate-standalone"),
  );
  if (!children.length) return;

  const stagger = Number(container.dataset.animateChainStagger ?? 0.15);
  const sequential = container.dataset.animateChainMode === "sequential";
  const start = container.dataset.animateChainStart ?? "top 90%";

  const tl = gsap.timeline({
    paused: true,
    scrollTrigger: { trigger: container, start, toggleActions: "play none none none" },
  });

  let cursor = 0;
  for (const child of children) {
    const name = child.dataset.animate as PresetName;
    if (!(name in PRESETS)) continue;
    const position = child.dataset.animatePosition ? Number(child.dataset.animatePosition) : cursor;
    const end = addReveal(tl, position, child, name, parseParams(child.dataset.animateParams));
    cursor = sequential ? end : cursor + stagger;
  }
}

function buildStandalone(el: HTMLElement): void {
  const name = el.dataset.animate as PresetName;
  if (!(name in PRESETS)) return;
  const immediate = el.dataset.animateStandalone === "immediate";
  const params = parseParams(el.dataset.animateParams);
  const tl = gsap.timeline(
    immediate
      ? { paused: false }
      : {
          paused: true,
          scrollTrigger: {
            trigger: el,
            start: el.dataset.animateTriggerStart ?? "top 90%",
            end: el.dataset.animateTriggerEnd ?? "top 70%",
            toggleActions: "play none none none",
          },
        },
  );
  addReveal(tl, 0, el, name, params);
}

function buildParallax(): void {
  if (coarsePointer || reduceMotion) return;
  document.querySelectorAll<HTMLElement>("[data-parallax-scroll]").forEach((el, index) => {
    const raw = el.dataset.parallaxScroll;
    const factor = (raw ? Number(raw) : FALLBACK_PARALLAX[index % FALLBACK_PARALLAX.length]) ?? 0.5;
    const sign = el.hasAttribute("data-parallax-reverse") ? -1 : 1;
    gsap.to(el, {
      y: factor * 1200 * sign,
      ease: "none",
      scrollTrigger: {
        trigger: document.body,
        start: "top top",
        end: "bottom bottom",
        scrub: true,
        invalidateOnRefresh: true,
      },
    });
  });
}

function initLenis(): Lenis | undefined {
  if (coarsePointer || reduceMotion) return undefined;
  const lenis = new Lenis({
    duration: 1.2,
    easing: (t: number) => Math.min(1, 1.001 - 2 ** (-10 * t)),
    orientation: "vertical",
    gestureOrientation: "vertical",
    smoothWheel: true,
  });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  document.documentElement.classList.add("lenis");
  (window as unknown as { lenis?: Lenis }).lenis = lenis;
  return lenis;
}

function initHeaderState(): void {
  const header = document.querySelector<HTMLElement>("[data-header]");
  if (!header) return;
  const update = () => header.classList.toggle("header-popup", window.scrollY > 24);
  update();
  window.addEventListener("scroll", update, { passive: true });
}

export function initMotion(): void {
  initLenis();
  initHeaderState();

  if (reduceMotion) {
    // Nothing to reveal: leave the page in its final state and keep scroll decoration static.
    ScrollTrigger.refresh(true);
    return;
  }

  document.querySelectorAll<HTMLElement>("[data-animate-standalone]").forEach(buildStandalone);
  document.querySelectorAll<HTMLElement>("[data-animate-chain]").forEach(buildChain);
  buildParallax();

  requestAnimationFrame(() => ScrollTrigger.refresh(true));
}
