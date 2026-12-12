/**
 * The hero backdrop: a 2D canvas dot-matrix hemisphere (walrus-re-spec §7.1, option 1).
 *
 * Dots sit on a latitude/longitude grid (brick-offset, jittered) so the field reads as the
 * halftone rings of the reference. Each dot's size and alpha come from its latitude, its depth
 * after rotation and a grazing light band just inside the limb. A handful of 1px lat/long arcs
 * supply the wireframe read. No WebGL.
 *
 * Cost control: trigonometry for the dot field is precomputed once per field, alphas are
 * quantised into a dozen batched paths, DPR is capped, and the field advances on every second
 * animation frame — a slow globe does not need 60 fps and the page keeps its scroll budget.
 */

const ROTATION_SPEED = 0.05; // rad/s — a full turn every ~2 minutes
const DOT_SPACING = 6.2; // CSS px between dots along the surface
const MAX_DOTS = 26000;
const BUCKETS = 12;
const MAX_ALPHA = 0.85;

const LAT_ARCS = [0.14, 0.3, 0.46, 0.63, 0.82, 1.02]; // sin(latitude)
const MERIDIANS = 8;

type Field = {
  count: number;
  sinLat: Float32Array;
  cosLat: Float32Array;
  sinLon: Float32Array;
  cosLon: Float32Array;
  rand: Float32Array;
};

function buildField(rx: number): Field {
  const rows = 150;
  const sinLat = new Float32Array(MAX_DOTS);
  const cosLat = new Float32Array(MAX_DOTS);
  const sinLon = new Float32Array(MAX_DOTS);
  const cosLon = new Float32Array(MAX_DOTS);
  const rand = new Float32Array(MAX_DOTS);
  let n = 0;

  for (let row = 0; row <= rows && n < MAX_DOTS; row++) {
    const baseLat = ((row + 0.5) / (rows + 1)) * (Math.PI / 2);
    const ringTrue = Math.max(0.02, Math.cos(baseLat));
    const perRing = Math.min(360, Math.max(6, Math.round((Math.PI * 2 * ringTrue * rx) / DOT_SPACING)));
    const offset = row % 2 === 0 ? 0 : Math.PI / perRing;

    for (let k = 0; k < perRing && n < MAX_DOTS; k++) {
      const jitterLat = (Math.random() - 0.5) * 0.006;
      const jitterLon = ((Math.random() - 0.5) * 0.6 * (Math.PI * 2)) / perRing;
      const lat = Math.min(Math.PI / 2, Math.max(0.004, baseLat + jitterLat));
      const lon = (k / perRing) * Math.PI * 2 + offset + jitterLon;
      sinLat[n] = Math.sin(lat);
      cosLat[n] = Math.cos(lat);
      sinLon[n] = Math.sin(lon);
      cosLon[n] = Math.cos(lon);
      rand[n] = Math.random();
      n++;
    }
  }

  return { count: n, sinLat, cosLat, sinLon, cosLon, rand };
}

// Bright band just inside the limb — the thing that makes a dot field read as a sphere.
const GRAZING = new Float32Array(257);
for (let i = 0; i <= 256; i++) {
  const rim = i / 256;
  GRAZING[i] = 0.85 + 1.7 * Math.exp(-(((rim - 0.08) / 0.08) ** 2));
}

export function mountHemisphere(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rx = 800;
  let field: Field | null = null;
  let tilt = 0.22;
  let rotation = 0;
  let last = 0;
  let raf = 0;
  let visible = true;

  let haze: CanvasGradient | null = null;
  let baseFade: CanvasGradient | null = null;
  let edgeFade: CanvasGradient | null = null;

  const buildGradients = () => {
    const cx = width / 2;
    const ry = Math.max(height * 0.92, 180);
    const cy = height * 1.02;

    haze = ctx.createRadialGradient(cx, cy - ry * 0.5, 0, cx, cy - ry * 0.5, rx * 0.92);
    haze.addColorStop(0, "rgba(150,168,178,0.035)");
    haze.addColorStop(0.62, "rgba(120,136,146,0.018)");
    haze.addColorStop(1, "rgba(0,0,0,0)");

    baseFade = ctx.createLinearGradient(0, height * 0.46, 0, height);
    baseFade.addColorStop(0, "rgba(0,0,0,0)");
    baseFade.addColorStop(0.66, "rgba(0,0,0,0.5)");
    baseFade.addColorStop(1, "rgba(0,0,0,0.98)");

    edgeFade = ctx.createLinearGradient(0, 0, width, 0);
    edgeFade.addColorStop(0, "rgba(0,0,0,0.92)");
    edgeFade.addColorStop(0.09, "rgba(0,0,0,0)");
    edgeFade.addColorStop(0.91, "rgba(0,0,0,0)");
    edgeFade.addColorStop(1, "rgba(0,0,0,0.92)");
  };

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const nextRx = Math.min(width * 0.58, 900);
    if (!field || Math.abs(nextRx - rx) > 12) {
      rx = nextRx;
      field = buildField(rx);
    }
    buildGradients();
    render();
  };

  const render = () => {
    if (!width || !height || !field) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const ry = Math.max(height * 0.92, 180);
    const cy = height * 1.02;

    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const cosR = Math.cos(rotation);
    const sinR = Math.sin(rotation);

    const project = (latSin: number, latCos: number, lonSin: number, lonCos: number) => {
      const x = latCos * lonSin;
      const z = latCos * lonCos;
      const y2 = latSin * cosT - z * sinT;
      const z2 = latSin * sinT + z * cosT;
      const x3 = x * cosR + z2 * sinR;
      const z3 = -x * sinR + z2 * cosR;
      return { sx: cx + x3 * rx, sy: cy - y2 * ry, depth: z3 };
    };

    if (haze) {
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, width, height);
    }

    // Wireframe: latitude rings, then meridians.
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(150,164,172,0.16)";
    const steps = 140;
    for (const sinLatArc of LAT_ARCS) {
      const lat = Math.asin(Math.min(sinLatArc, 1));
      const sLat = Math.sin(lat);
      const cLat = Math.cos(lat);
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const lon = (s / steps) * Math.PI * 2;
        const p = project(sLat, cLat, Math.sin(lon), Math.cos(lon));
        if (s === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(150,164,172,0.12)";
    for (let m = 0; m < MERIDIANS; m++) {
      const lon = (m / MERIDIANS) * Math.PI * 2;
      const lonSin = Math.sin(lon);
      const lonCos = Math.cos(lon);
      ctx.beginPath();
      for (let s = 0; s <= 56; s++) {
        const lat = (s / 56) * (Math.PI / 2);
        const p = project(Math.sin(lat), Math.cos(lat), lonSin, lonCos);
        if (s === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();
    }

    const scale = Math.min(1.35, Math.max(0.85, rx / 760));
    const paths: Path2D[] = [];
    for (let b = 0; b < BUCKETS; b++) paths.push(new Path2D());

    for (let i = 0; i < field.count; i++) {
      const sLat = field.sinLat[i] as number;
      const cLat = field.cosLat[i] as number;
      const sLon = field.sinLon[i] as number;
      const cLon = field.cosLon[i] as number;

      // sin(lon + rotation) / cos(lon + rotation) by angle addition — no per-dot trig.
      const rotSin = sLon * cosR + cLon * sinR;
      const rotCos = cLon * cosR - sLon * sinR;

      const x = cLat * rotSin;
      const z = cLat * rotCos;
      const y2 = sLat * cosT - z * sinT;
      const z2 = sLat * sinT + z * cosT;
      const x3 = x * cosR + z2 * sinR;
      const z3 = -x * sinR + z2 * cosR;

      const sy = cy - y2 * ry;
      if (sy > cy + 2) continue;

      const rim = sLat;
      const depth = (z3 + 1) / 2;
      const light = 0.85 + 0.35 * Math.max(0, 0.65 * sLat - 0.5 * cLat * rotCos);
      const grazing = GRAZING[Math.min(256, Math.max(0, Math.round(rim * 256)))] as number;

      const alpha =
        0.58 *
        (0.55 + 0.5 * (1 - rim)) *
        (0.45 + 0.55 * depth) *
        light *
        (0.7 + 0.4 * (field.rand[i] as number)) *
        grazing;
      if (alpha < 0.02) continue;

      const size = (1.25 + 0.7 * depth) * scale * (0.9 + 0.25 * grazing);
      const bucket = Math.min(BUCKETS - 1, Math.floor((Math.min(alpha, MAX_ALPHA) / MAX_ALPHA) * BUCKETS));
      (paths[bucket] as Path2D).rect(cx + x3 * rx, sy, size, size);
    }

    ctx.fillStyle = "#eef2f4";
    for (let b = 0; b < BUCKETS; b++) {
      ctx.globalAlpha = ((b + 1) / BUCKETS) * MAX_ALPHA;
      ctx.fill(paths[b] as Path2D);
    }
    ctx.globalAlpha = 1;

    // Dissolve the base and the outer edges into the page.
    ctx.globalCompositeOperation = "destination-out";
    if (baseFade) {
      ctx.fillStyle = baseFade;
      ctx.fillRect(0, 0, width, height);
    }
    if (edgeFade) {
      ctx.fillStyle = edgeFade;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.globalCompositeOperation = "source-over";
  };

  const tick = (time: number) => {
    if (!last) last = time;
    const delta = Math.min((time - last) / 1000, 0.05);
    last = time;
    // The globe turns slowly; advancing it every other frame keeps scroll at 60 fps.
    if (visible && delta > 0.016) {
      rotation += delta * ROTATION_SPEED;
      render();
    }
    raf = requestAnimationFrame(tick);
  };

  canvas.addEventListener("hemisphere:tilt", ((event: CustomEvent<number>) => {
    tilt = 0.2 + event.detail * 0.12;
    if (reduceMotion || !raf) render();
  }) as EventListener);

  new ResizeObserver(resize).observe(canvas);

  if (reduceMotion) {
    rotation = 0.4;
    resize();
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
    last = 0;
  });
  observer.observe(canvas);

  resize();
  raf = requestAnimationFrame(tick);
}
