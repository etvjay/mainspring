/**
 * The settlement flow: a clause opens the story, seven labelled hops carry it around the isometric
 * plate, and a mint receipt leg closes it. Each hop draws its beam while the narrator line and the
 * story rail follow the same beat.
 *
 * The diagram, the hop labels and the full story rail are already in the markup, so none of this is
 * required for the section to read: with JavaScript off, or reduced motion, the scene stays lit and
 * the rail tells the whole story. When motion is allowed the sequence arms itself off-screen and
 * plays once when the section reaches the viewport, then leaves a slow ambient packet running while
 * the section is on screen.
 */
import gsap from "gsap";
import ScrollTrigger from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

const HOP_GAP = 1.0; // seconds between one hop starting and the next
const TRAVEL = 0.82; // seconds a packet takes to cross a beam
const TRAIL = 38; // length of the travelling light segment, in user units
const INTAKE = 0.85; // seconds before the first numbered hop while the clause is carried in

type Beam = {
  group: SVGGElement;
  wire: SVGPathElement;
  trail: SVGPathElement;
  packet: SVGCircleElement;
  length: number;
};

function collectBeams(root: HTMLElement): Beam[] {
  const beams: Beam[] = [];
  for (const group of root.querySelectorAll<SVGGElement>("[data-beam]")) {
    const wire = group.querySelector<SVGPathElement>(".beam-wire");
    const trail = group.querySelector<SVGPathElement>(".beam-trail");
    const packet = group.querySelector<SVGCircleElement>(".beam-packet");
    if (!wire || !trail || !packet) continue;
    const length = wire.getTotalLength();
    if (!Number.isFinite(length) || length < 2) continue;
    beams.push({ group, wire, trail, packet, length });
  }
  return beams;
}

const pad = (n: number): string => String(n).padStart(2, "0");

export function mountFlow(root: HTMLElement): void {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nodeEls = Array.from(root.querySelectorAll<SVGGElement>("[data-node]"));
  const storyEls = Array.from(root.querySelectorAll<HTMLElement>("[data-step]"));
  const hopEls = Array.from(root.querySelectorAll<HTMLElement>("[data-hop]"));
  const counterEl = root.querySelector<HTMLElement>("[data-counter]");
  const captionEl = root.querySelector<HTMLElement>("[data-caption]");
  const beams = collectBeams(root);

  const stepLabel = root.dataset.stepLabel ?? "Step";
  const finalLabel = root.dataset.finalLabel ?? "Settled";
  const total = storyEls.length;

  const captionOf = (index: number): string =>
    storyEls[index]?.querySelector(".story-caption")?.textContent?.trim() ?? "";

  const setNarrator = (index: number) => {
    if (counterEl) counterEl.textContent = `${stepLabel} ${pad(index + 1)} / ${pad(total)}`;
    if (captionEl) captionEl.textContent = captionOf(index);
  };

  const setFinalNarrator = () => {
    if (counterEl) counterEl.textContent = `${finalLabel} · ${pad(total)} / ${pad(total)}`;
    if (captionEl) captionEl.textContent = captionOf(total - 1);
  };

  const lightUp = (id: string | null) => {
    if (!id) return;
    const node = root.querySelector(`[data-node="${id}"]`);
    node?.classList.add("is-lit");
    root.querySelector(`[data-label="${id}"]`)?.classList.add("is-lit");
    if (!node) return;
    node.classList.add("is-hit");
    window.setTimeout(() => node.classList.remove("is-hit"), 1000);
  };

  const lightStep = (index: number) => {
    for (const story of storyEls) story.classList.remove("is-current");
    storyEls[index]?.classList.add("is-lit", "is-current");
    root.querySelector(`[data-hop="${index + 1}"]`)?.classList.add("is-lit");
    setNarrator(index);
  };

  if (reduceMotion) {
    for (const node of nodeEls) node.classList.add("is-lit");
    for (const hop of hopEls) hop.classList.add("is-lit");
    for (const story of storyEls) story.classList.add("is-lit");
    for (const label of root.querySelectorAll("[data-label]")) label.classList.add("is-lit");
    setFinalNarrator();
    root.classList.add("is-settled");
    return;
  }

  // Arm: everything starts cold so the first play reads as a build, not a highlight. Without this
  // class (JavaScript off) the markup is fully lit, which is the static fallback.
  root.classList.add("is-armed");
  for (const beam of beams) {
    gsap.set(beam.trail, { opacity: 0, strokeDasharray: `${TRAIL} ${beam.length}`, strokeDashoffset: -TRAIL });
    gsap.set(beam.packet, { opacity: 0 });
  }

  const hop = (beam: Beam) => {
    const progress = { p: 0 };
    const tl = gsap.timeline();
    tl.to(beam.trail, { opacity: 0.95, duration: 0.18, ease: "power1.out" }, 0);
    tl.fromTo(
      beam.trail,
      { strokeDashoffset: -TRAIL },
      { strokeDashoffset: beam.length, duration: TRAVEL, ease: "none" },
      0,
    );
    tl.to(beam.packet, { opacity: 1, duration: 0.14, ease: "none" }, 0);
    tl.to(
      progress,
      {
        p: beam.length,
        duration: TRAVEL,
        ease: "none",
        onUpdate: () => {
          const point = beam.wire.getPointAtLength(progress.p);
          beam.packet.setAttribute("cx", String(point.x));
          beam.packet.setAttribute("cy", String(point.y));
        },
      },
      0,
    );
    tl.to(beam.packet, { opacity: 0, duration: 0.16, ease: "none" }, TRAVEL - 0.1);
    tl.to(beam.trail, { opacity: 0.22, duration: 0.55, ease: "power2.out" }, TRAVEL);
    return tl;
  };

  // Ambient: while the section is on screen a few packets keep drifting, slow enough to ignore.
  const ambient = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 2.2 });
  beams
    .filter((beam) => !beam.group.classList.contains("beam--receipt") && !beam.group.classList.contains("beam--intake"))
    .forEach((beam, index) => {
      ambient.add(hop(beam), index * 0.75);
    });

  const story = gsap.timeline({
    paused: true,
    scrollTrigger: { trigger: root, start: "top 72%", toggleActions: "play none none none" },
    onComplete: () => {
      root.classList.remove("is-armed");
      root.classList.add("is-settled");
      setFinalNarrator();
      ambient.play();
    },
  });

  const intakeBeam = beams.find((beam) => Number(beam.group.dataset.beam) === 0);
  const tailBeam = beams.find((beam) => Number(beam.group.dataset.beam) === total + 1);

  // The opener: the clause is carried into Arc before the first numbered hop.
  story.call(() => lightUp("clause"), undefined, 0);
  if (intakeBeam) {
    story.add(hop(intakeBeam), 0);
    story.call(() => lightUp("arc"), undefined, TRAVEL * 0.9);
  }

  storyEls.forEach((_, index) => {
    const n = index + 1;
    const beam = beams.find((b) => Number(b.group.dataset.beam) === n);
    const at = INTAKE + index * HOP_GAP;
    story.call(() => lightStep(index), undefined, at);

    if (!beam) {
      story.call(() => lightUp("arc"), undefined, at + 0.1);
      return;
    }

    const through = (beam.group.dataset.through ?? "").split(" ").filter(Boolean);
    through.forEach((id, hopIndex) => {
      story.call(() => lightUp(id), undefined, at + TRAVEL * (0.35 + hopIndex * 0.28));
    });
    story.add(hop(beam), at);
    story.call(() => lightUp(beam.group.dataset.to ?? null), undefined, at + TRAVEL * 0.72);
  });

  // The close: the receipt is written back to Walrus and the settled marker lights.
  const tailAt = INTAKE + (total - 1) * HOP_GAP + TRAVEL * 1.1;
  if (tailBeam) {
    story.add(hop(tailBeam), tailAt);
    story.call(() => lightUp("walrus"), undefined, tailAt + TRAVEL * 0.6);
    story.call(() => lightUp("settled"), undefined, tailAt + TRAVEL * 0.95);
  }
  story.call(setFinalNarrator, undefined, tailAt + TRAVEL);

  ScrollTrigger.create({
    trigger: root,
    start: "top bottom",
    end: "bottom top",
    onEnter: () => {
      if (root.classList.contains("is-settled")) ambient.play();
    },
    onEnterBack: () => {
      if (root.classList.contains("is-settled")) ambient.play();
    },
    onLeave: () => ambient.pause(),
    onLeaveBack: () => ambient.pause(),
  });
}
