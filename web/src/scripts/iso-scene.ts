/**
 * Build-time geometry for the settlement flow diagram.
 *
 * One 30° isometric projection drives everything: the glass boxes, the dot-matrix plate, the
 * beams and the label anchors. The maths runs during the Astro build, so the page ships plain
 * SVG that already looks right with JavaScript off; the client script only adds motion.
 */

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;

export type Vec3 = readonly [number, number, number];
export type Pt = { x: number; y: number };

export interface NodeSpec {
  id: string;
  title: string;
  meta: string;
  x: number;
  z: number;
  hw: number;
  hd: number;
  ht: number;
  /** the lit core cube, and the dot-matrix lid — reserved for Arc */
  core?: boolean;
  /** the two terminal markers: a low plinth that opens and closes the story */
  anchor?: "start" | "end";
  /** label nudge in scene units, applied after projection */
  label?: LabelSpec;
}

export interface LabelSpec {
  dx?: number;
  dy?: number;
  align?: "center" | "end" | "start";
}

export interface StepSpec {
  n: number;
  title: string;
  /** the verb phrase printed on the beam itself */
  short?: string;
  actor: string;
  detail: string;
  from: string;
  /** intermediate node ids the beam threads through before `to` */
  via?: string[];
  to: string;
  self?: boolean;
  /** the mint write-back leg from Arc to the settled marker */
  receipt?: boolean;
  /** the unnumbered opener that carries the clause into Arc */
  intake?: boolean;
}

export const K = 46;

export function project([x, y, z]: Vec3, k: number): Pt {
  return { x: (x - z) * COS30 * k, y: (x + z) * SIN30 * k - y * k };
}

const fmt = (n: number): string => {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

function poly(points: Vec3[], k: number): string {
  return points
    .map((p) => {
      const q = project(p, k);
      return `${fmt(q.x)},${fmt(q.y)}`;
    })
    .join(" ");
}

function line(points: Vec3[], k: number): string {
  const [a, b] = points.map((p) => project(p, k));
  if (!a || !b) return "";
  return `M${fmt(a.x)},${fmt(a.y)}L${fmt(b.x)},${fmt(b.y)}`;
}

interface Box {
  base: string;
  sides: [string, string];
  top: string;
  rims: string[];
  topDots: Pt[];
  anchors: { top: Pt; front: Pt; bottom: Pt };
}

function box(spec: NodeSpec, k: number): Box {
  const { x, z, hw, hd, ht } = spec;
  const x0 = x - hw;
  const x1 = x + hw;
  const z0 = z - hd;
  const z1 = z + hd;

  const corners: Vec3[] = [
    [x0, 0, z0],
    [x1, 0, z0],
    [x1, 0, z1],
    [x0, 0, z1],
  ];
  const up = ([px, , pz]: Vec3): Vec3 => [px, ht, pz];

  // The near corner (max x+z) is where the two lit faces meet.
  const right = poly(
    [
      [x1, 0, z0],
      [x1, 0, z1],
      up([x1, 0, z1]),
      up([x1, 0, z0]),
    ],
    k,
  );
  const left = poly(
    [
      [x1, 0, z1],
      [x0, 0, z1],
      up([x0, 0, z1]),
      up([x1, 0, z1]),
    ],
    k,
  );

  const rims = [
    line([[x1, 0, z1], up([x1, 0, z1])], k),
    line([up([x1, 0, z1]), up([x1, 0, z0])], k),
    line([up([x1, 0, z1]), up([x0, 0, z1])], k),
  ];

  const topDots: Pt[] = [];
  if (spec.core) {
    const nu = 13;
    const nv = 13;
    for (let i = 1; i < nu; i++) {
      for (let j = 1; j < nv; j++) {
        const px = x0 + ((x1 - x0) * i) / nu;
        const pz = z0 + ((z1 - z0) * j) / nv;
        topDots.push(project([px, ht, pz], k));
      }
    }
  }

  return {
    base: poly(corners, k),
    sides: [left, right],
    top: poly(corners.map(up), k),
    rims,
    topDots,
    anchors: {
      top: project([x, ht, z], k),
      front: project([x + hw, 0, z + hd], k),
      bottom: project([x, 0, z], k),
    },
  };
}

/** A quadratic through the given points, plus a sampled polyline for picking a label point. */
function curve(points: Pt[], lift: number): { d: string; samples: Pt[] } {
  const d = smooth(points, lift);
  const samples: Pt[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const c = control(a, b, lift);
    for (let t = 0; t <= 10; t++) {
      const u = t / 10;
      const w0 = (1 - u) * (1 - u);
      const w1 = 2 * (1 - u) * u;
      const w2 = u * u;
      samples.push({ x: w0 * a.x + w1 * c.x + w2 * b.x, y: w0 * a.y + w1 * c.y + w2 * b.y });
    }
  }
  return { d, samples };
}

function control(a: Pt, b: Pt, lift: number): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = len * lift;
  return { x: (a.x + b.x) / 2 + (-dy / len) * bend, y: (a.y + b.y) / 2 + (dx / len) * bend };
}

/** The point half way along a sampled polyline. */
function midpoint(samples: Pt[]): Pt | null {
  if (samples.length < 2) return samples[0] ?? null;
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a && b) total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  let walked = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (!a || !b) continue;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (walked + seg >= total / 2) {
      const f = seg === 0 ? 0 : (total / 2 - walked) / seg;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    walked += seg;
  }
  return samples[samples.length - 1] ?? null;
}

function smooth(points: Pt[], lift: number): string {
  if (points.length < 2) return "";
  const head = points[0];
  if (!head) return "";
  let d = `M${fmt(head.x)},${fmt(head.y)}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const c = control(a, b, lift);
    d += ` Q${fmt(c.x)},${fmt(c.y)} ${fmt(b.x)},${fmt(b.y)}`;
  }
  return d;
}

export interface SceneLabel {
  id: string;
  title: string;
  meta: string;
  anchor: "start" | "end" | null;
  /** percentages of the scene box */
  left: number;
  top: number;
  align: "center" | "end" | "start";
}

export interface SceneNode {
  id: string;
  core: boolean;
  anchor: "start" | "end" | null;
  base: string;
  left: string;
  right: string;
  top: string;
  rims: string[];
  topDots: Pt[];
  center: Pt;
  /** the lid's projected ellipse, used for the light pool and the inner glow */
  lid: { cx: number; cy: number; rx: number; ry: number };
}

export interface SceneBeam {
  step: number;
  from: string;
  to: string;
  via: string[];
  d: string;
  start: Pt | null;
  end: Pt | null;
  mid: { left: number; top: number } | null;
  /** the verb phrase printed at the hop's midpoint */
  label: string | null;
  receipt: boolean;
  intake: boolean;
  self: boolean;
}

export interface Scene {
  width: number;
  height: number;
  floor: string;
  grid: string[];
  dots: Pt[];
  nodes: SceneNode[];
  beams: SceneBeam[];
  labels: SceneLabel[];
}

/** The dot-matrix plate under the boxes, grown from wherever the boxes actually sit. */
function floorRect(nodes: NodeSpec[], margin = 1.7) {
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let z0 = Number.POSITIVE_INFINITY;
  let z1 = Number.NEGATIVE_INFINITY;
  for (const n of nodes) {
    x0 = Math.min(x0, n.x - n.hw);
    x1 = Math.max(x1, n.x + n.hw);
    z0 = Math.min(z0, n.z - n.hd);
    z1 = Math.max(z1, n.z + n.hd);
  }
  return { x0: x0 - margin, x1: x1 + margin, z0: z0 - margin, z1: z1 + margin };
}

export function buildScene(nodes: NodeSpec[], steps: StepSpec[]): Scene {
  const FLOOR = floorRect(nodes);
  const boxes = new Map<string, Box>();
  for (const n of nodes) boxes.set(n.id, box(n, K));

  // Bounds come from the boxes, not the plate: the plate is allowed to run off the frame.
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const track = (p: Pt) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const n of nodes) {
    track(project([n.x - n.hw, n.ht, n.z - n.hd], K));
    track(project([n.x + n.hw, 0, n.z + n.hd], K));
    track(project([n.x + n.hw, n.ht, n.z - n.hd], K));
    track(project([n.x - n.hw, n.ht, n.z + n.hd], K));
  }
  minY -= 14; // headroom for the beams' arcs
  maxY += 118; // room for the labels under each box, even when the scene is small

  const pad = 14;
  const width = maxX - minX + pad * 2;
  const height = maxY - minY + pad * 2;
  const shift = (p: Pt): Pt => ({ x: p.x - minX + pad, y: p.y - minY + pad });
  const shiftPath = (d: string): string =>
    d.replace(
      /(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g,
      (_m, a: string, b: string) => `${fmt(Number(a) - minX + pad)},${fmt(Number(b) - minY + pad)}`,
    );

  const dots: Pt[] = [];
  const dotStep = 0.62;
  for (let gx = FLOOR.x0 + 0.4; gx <= FLOOR.x1 - 0.3; gx += dotStep) {
    for (let gz = FLOOR.z0 + 0.4; gz <= FLOOR.z1 - 0.3; gz += dotStep) {
      dots.push(shift(project([gx, 0, gz], K)));
    }
  }

  const grid: string[] = [];
  for (let gx = Math.ceil(FLOOR.x0 / 3) * 3; gx <= FLOOR.x1; gx += 3) {
    const a = shift(project([gx, 0, FLOOR.z0], K));
    const b = shift(project([gx, 0, FLOOR.z1], K));
    grid.push(`M${fmt(a.x)},${fmt(a.y)}L${fmt(b.x)},${fmt(b.y)}`);
  }
  for (let gz = Math.ceil(FLOOR.z0 / 3) * 3; gz <= FLOOR.z1; gz += 3) {
    const a = shift(project([FLOOR.x0, 0, gz], K));
    const b = shift(project([FLOOR.x1, 0, gz], K));
    grid.push(`M${fmt(a.x)},${fmt(a.y)}L${fmt(b.x)},${fmt(b.y)}`);
  }

  const sceneNodes: SceneNode[] = nodes.map((n) => {
    const b = boxes.get(n.id) as Box;
    const lidCenter = shift(project([n.x, n.ht, n.z], K));
    return {
      id: n.id,
      core: Boolean(n.core),
      anchor: n.anchor ?? null,
      base: shiftPath(b.base),
      left: shiftPath(b.sides[0]),
      right: shiftPath(b.sides[1]),
      top: shiftPath(b.top),
      rims: b.rims.map(shiftPath),
      topDots: b.topDots.map(shift),
      center: shift(b.anchors.bottom),
      lid: {
        cx: lidCenter.x,
        cy: lidCenter.y,
        rx: (n.hw + n.hd) * COS30 * K * 0.92,
        ry: (n.hw + n.hd) * SIN30 * K * 0.92,
      },
    };
  });

  const byId = new Map(nodes.map((n) => [n.id, n]));

  /** Where a beam leaves a box: the point on the lid's edge facing the next hop. */
  const port = (n: NodeSpec, tx: number, tz: number): Vec3 => {
    const dx = tx - n.x;
    const dz = tz - n.z;
    const t = Math.min(
      Math.abs(dx) < 1e-6 ? Number.POSITIVE_INFINITY : n.hw / Math.abs(dx),
      Math.abs(dz) < 1e-6 ? Number.POSITIVE_INFINITY : n.hd / Math.abs(dz),
    );
    const f = Number.isFinite(t) ? t * 0.96 : 0;
    return [n.x + dx * f, n.ht + 0.04, n.z + dz * f];
  };

  const beams: SceneBeam[] = [];
  for (const s of steps) {
    const from = byId.get(s.from);
    const to = byId.get(s.to);
    if (!from || !to) continue;
    const hops = [from, ...(s.via ?? []).map((id) => byId.get(id)).filter((n): n is NodeSpec => Boolean(n)), to];
    const points: Pt[] = [];
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i];
      if (!hop) continue;
      const next = hops[i + 1] ?? hops[i - 1] ?? hop;
      const rise = i === 0 || i === hops.length - 1 ? 0 : 0.3;
      const p = port(hop, next.x, next.z);
      points.push(shift(project([p[0], p[1] + rise, p[2]], K)));
    }
    const shape = s.self ? null : curve(points, s.receipt ? 0.09 : 0.11);
    // A self-step (the escrow lock) is marked on the actor's own lid.
    const mid = shape
      ? midpoint(shape.samples)
      : shift(project([from.x, from.ht, from.z], K));
    beams.push({
      step: s.n,
      from: s.from,
      to: s.to,
      via: s.via ?? [],
      d: shape?.d ?? "",
      start: s.self ? null : (points[0] ?? null),
      end: s.self ? null : (points[points.length - 1] ?? null),
      mid: mid
        ? {
            left: Math.round((mid.x / width) * 1000) / 10,
            top: Math.round((mid.y / height) * 1000) / 10,
          }
        : null,
      label: s.receipt || s.intake ? null : (s.short ?? null),
      receipt: Boolean(s.receipt),
      intake: Boolean(s.intake),
      self: Boolean(s.self),
    });
  }

  const labels: SceneLabel[] = nodes.map((n) => {
    const b = boxes.get(n.id) as Box;
    const p = shift({
      x: b.anchors.front.x + (n.label?.dx ?? 0),
      y: b.anchors.front.y + (n.label?.dy ?? 16),
    });
    return {
      id: n.id,
      title: n.title,
      meta: n.meta,
      anchor: n.anchor ?? null,
      left: Math.round((p.x / width) * 1000) / 10,
      top: Math.round((p.y / height) * 1000) / 10,
      align: n.label?.align ?? "center",
    };
  });

  return {
    width,
    height,
    floor: shiftPath(
      poly(
        [
          [FLOOR.x0, 0, FLOOR.z0],
          [FLOOR.x1, 0, FLOOR.z0],
          [FLOOR.x1, 0, FLOOR.z1],
          [FLOOR.x0, 0, FLOOR.z1],
        ],
        K,
      ),
    ),
    grid,
    dots,
    nodes: sceneNodes,
    beams,
    labels,
  };
}
