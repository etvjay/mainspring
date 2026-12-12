/**
 * The settlement flow: seven hops, each one a beam that draws itself from one glass actor to the
 * next while the step ledger lights the row it belongs to.
 *
 * The diagram is already settled in the markup, so none of this is required for it to look right:
 * with reduced motion (or no JavaScript) the page keeps the static, fully lit state. When motion is
 * allowed the sequence arms itself off-screen and plays once when the section reaches the viewport,
 * then leaves a slow ambient packet running while the section is on screen.
 */
import gsap from "gsap";
import ScrollTrigger from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

const HOP_GAP = 0.62; // seconds between one hop starting and the next
const TRAVEL = 0.82; // seconds a packet takes to cross a beam
const TRAIL = 38; // length of the travelling light segment, in user units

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

export function mountFlow(root: HTMLElement): void {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nodeEls = Array.from(root.querySelectorAll<SVGGElement>("[data-node]"));
  const stepEls = Array.from(root.querySelectorAll<HTMLElement>("[data-step]"));
  const beams = collectBeams(root);

  const lightUp = (id: string | null) => {
    if (!id) return;
    const node = root.querySelector(`[data-node="${id}"]`);
    node?.classList.add("is-lit");
    root.querySelector(`[data-label="${id}"]`)?.classList.add("is-lit");
    if (!node) return;
    node.classList.add("is-hit");
    window.setTimeout(() => node.classList.remove("is-hit"), 1000);
  };

  const lightStepsThrough = (index: number) => {
    stepEls[index]?.classList.add("is-lit");
    root.querySelector(`[data-beam-num="${index + 1}"]`)?.classList.add("is-lit");
  };

  if (reduceMotion) {
    for (const node of nodeEls) node.classList.add("is-lit");
    for (const num of root.querySelectorAll("[data-beam-num]")) num.classList.add("is-lit");
    for (const step of stepEls) step.classList.add("is-lit");
    for (const label of root.querySelectorAll("[data-label]")) label.classList.add("is-lit");
    root.classList.add("is-settled");
    return;
  }

  // Arm: everything starts cold so the first play reads as a build, not a highlight.
  gsap.set(nodeEls.map((node) => node.querySelector(".node-glow")), { opacity: 0 });
  for (const beam of beams) {
    gsap.set(beam.trail, { opacity: 0, strokeDasharray: `${TRAIL} ${beam.length}`, strokeDashoffset: -TRAIL });
    gsap.set(beam.packet, { opacity: 0 });
  }

  const hop = (beam: Beam) => {
    const counter = { p: 0 };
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
      counter,
      {
        p: beam.length,
        duration: TRAVEL,
        ease: "none",
        onUpdate: () => {
          const point = beam.wire.getPointAtLength(counter.p);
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
    .filter((beam) => !beam.group.classList.contains("beam--receipt"))
    .forEach((beam, index) => {
      ambient.add(hop(beam), index * 0.75);
    });

  const story = gsap.timeline({
    paused: true,
    scrollTrigger: { trigger: root, start: "top 72%", toggleActions: "play none none none" },
    onComplete: () => {
      root.classList.add("is-settled");
      ambient.play();
    },
  });

  stepEls.forEach((_, index) => {
    const n = index + 1;
    const beam = beams.find((b) => Number(b.group.dataset.beam) === n);
    const at = index * HOP_GAP;
    story.call(() => lightStepsThrough(index), undefined, at);

    if (!beam) {
      // Step 1 lands on Arc itself: the escrow lock is a pulse, not a hop.
      const glow = root.querySelector<SVGElement>('[data-node="arc"] .node-glow');
      story.call(() => lightUp("arc"), undefined, at);
      if (glow) {
        story.to(glow, { opacity: 0.95, duration: 0.5, ease: "power2.out" }, at);
        story.to(glow, { opacity: 0.55, duration: 0.9, ease: "power2.out" }, at + 0.5);
      }
      return;
    }

    story.add(hop(beam), at);
    story.call(() => lightUp(beam.group.dataset.to ?? null), undefined, at + TRAVEL * 0.72);
  });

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
