// imagInativ — deterministic flood-task generator.
//
// Generates synthetic SAR-like satellite scenes (256x256) where the water mask
// is known BY CONSTRUCTION (geometry), then CROSS-CHECKS it against an
// independent brightness-threshold classifier. A task only ships if the two
// implementations agree (IoU >= 0.995). No GPU, no ML, no labeling.
//
// Output: public/tasks/<id>.png (image), <id>.mask.png (ground-truth overlay),
//         public/tasks.json (frozen benchmark with reference answers).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePNG } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public');
const TASKS_DIR = join(OUT, 'tasks');
mkdirSync(TASKS_DIR, { recursive: true });
const SIZE = 256;

// ---------- deterministic RNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- water mask from geometry (cheap; used for probing AND painting) ----------
function maskFor(shapes) {
  const mask = new Uint8Array(SIZE * SIZE);
  for (const sh of shapes) {
    if (sh.kind === 'blob') {
      const R = sh.r0 * 1.7; // max perturbation bound
      const x0 = Math.max(0, Math.floor(sh.cx - R)), x1 = Math.min(SIZE - 1, Math.ceil(sh.cx + R));
      const y0 = Math.max(0, Math.floor(sh.cy - R)), y1 = Math.min(SIZE - 1, Math.ceil(sh.cy + R));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x - sh.cx, dy = y - sh.cy;
          const r = Math.hypot(dx, dy);
          const th = Math.atan2(dy, dx);
          const rad =
            sh.r0 *
            (1 + 0.34 * Math.sin(3 * th + sh.p1) + 0.2 * Math.sin(5 * th + sh.p2) + 0.13 * Math.sin(8 * th + sh.p3));
          if (r <= rad) mask[y * SIZE + x] = 1;
        }
      }
    } else if (sh.kind === 'river') {
      // quadratic bezier, sampled densely
      const pts = [];
      for (let i = 0; i <= 100; i++) {
        const t = i / 100, u = 1 - t;
        pts.push([
          u * u * sh.p0[0] + 2 * u * t * sh.p1[0] + t * t * sh.p2[0],
          u * u * sh.p0[1] + 2 * u * t * sh.p1[1] + t * t * sh.p2[1],
        ]);
      }
      const halfW = sh.w / 2;
      const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])) - halfW));
      const x1 = Math.min(SIZE - 1, Math.ceil(Math.max(...pts.map((p) => p[0])) + halfW));
      const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])) - halfW));
      const y1 = Math.min(SIZE - 1, Math.ceil(Math.max(...pts.map((p) => p[1])) + halfW));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          let best = Infinity;
          for (const [px, py] of pts) {
            const d = (x - px) * (x - px) + (y - py) * (y - py);
            if (d < best) best = d;
          }
          if (best <= halfW * halfW) mask[y * SIZE + x] = 1;
        }
      }
    }
  }
  return mask;
}

// ---------- SAR-like rendering ----------
// Land: brighter, heavily textured (speckle). Water: dark, smooth, faint speckle.
// Geometry defines water exactly; brightness is painted from the geometry mask.
function renderScene(rng, shapes) {
  const mask = maskFor(shapes);
  const img = new Uint8Array(SIZE * SIZE * 3);

  // value-noise grid for land texture
  const g = 17; // grid cells
  const grid = Array.from({ length: (g + 1) * (g + 1) }, () => rng());
  const vnoise = (x, y) => {
    const fx = (x / SIZE) * g, fy = (y / SIZE) * g;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const s = (a, b) => grid[b * (g + 1) + a];
    const lerp = (a, b, t) => a + (b - a) * t;
    return lerp(lerp(s(x0, y0), s(x0 + 1, y0), tx), lerp(s(x0, y0 + 1), s(x0 + 1, y0 + 1), tx), ty);
  };

  // paint brightness from mask (the ONLY thing brightness is used for at build time)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      let v;
      if (mask[i]) {
        v = 42 + vnoise(x, y) * 22 + (rng() - 0.5) * 14; // dark, low-texture
      } else {
        v = 138 + vnoise(x, y) * 66 + (rng() - 0.5) * 36; // bright, textured
      }
      v = Math.max(8, Math.min(235, v));
      img[i * 3] = v; img[i * 3 + 1] = v; img[i * 3 + 2] = v;
    }
  }
  return { img, mask };
}

// ---------- independent check #2: brightness-threshold classifier ----------
// Recovers water purely from pixels (threshold 100, between water <=~75 and
// land >=~120 bands) — an implementation independent of the geometry math.
function classifyByBrightness(img) {
  const m = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) m[i] = img[i * 3] < 100 ? 1 : 0;
  return m;
}

function iou(a, b) {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) inter++;
    if (a[i] || b[i]) union++;
  }
  return union === 0 ? 1 : inter / union;
}

function fraction(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n / mask.length;
}

// ---------- shape samplers ----------
function sampleWater(rng, { wantWater, maxTry = 40 } = {}) {
  // returns a shape list; may be empty (water-free scene) or blobs/rivers
  if (!wantWater) return [];
  for (let t = 0; t < maxTry; t++) {
    const style = rng();
    if (style < 0.55) {
      const n = 1 + Math.floor(rng() * 3);
      const shapes = [];
      for (let k = 0; k < n; k++) {
        shapes.push({
          kind: 'blob',
          cx: 40 + rng() * (SIZE - 80),
          cy: 40 + rng() * (SIZE - 80),
          r0: 26 + rng() * 52,
          p1: rng() * Math.PI * 2,
          p2: rng() * Math.PI * 2,
          p3: rng() * Math.PI * 2,
        });
      }
      if (fitsFraction(shapes, rng, 0.05, 0.55)) return shapes;
    } else {
      const edge = Math.floor(rng() * 4);
      const onEdge = (a) => (edge % 2 === 0 ? (edge === 0 ? 0 : SIZE) : a);
      const shapes = [
        {
          kind: 'river',
          p0: [onEdge(0), rng() * SIZE],
          p1: [SIZE * 0.5 + (rng() - 0.5) * 160, SIZE * 0.5 + (rng() - 0.5) * 160],
          p2: [edge % 2 === 0 ? rng() * SIZE : (edge === 2 ? 0 : SIZE), rng() * SIZE],
          w: 8 + rng() * 26,
        },
      ];
      // fix endpoints to opposite edges deterministically
      shapes[0].p0 = [edge === 0 ? 0 : edge === 2 ? SIZE : 0, rng() * SIZE];
      shapes[0].p2 = [edge === 0 ? SIZE : edge === 2 ? 0 : rng() * SIZE, rng() * SIZE];
      if (edge === 1 || edge === 3) {
        shapes[0].p0 = [rng() * SIZE, edge === 1 ? 0 : SIZE];
        shapes[0].p2 = [rng() * SIZE, edge === 1 ? SIZE : 0];
      }
      if (fitsFraction(shapes, rng, 0.04, 0.4)) return shapes;
    }
  }
  return [];
}

function fitsFraction(shapes, rng, lo, hi) {
  const f = fraction(maskFor(shapes)); // geometry only — no rendering cost
  return f >= lo && f <= hi;
}

// scale shapes about image center (for change tasks)
function scaleShapes(shapes, f) {
  const c = SIZE / 2;
  return shapes.map((s) => {
    if (s.kind === 'blob')
      return { ...s, cx: c + (s.cx - c) * f, cy: c + (s.cy - c) * f, r0: s.r0 * f };
    return {
      ...s,
      p0: [c + (s.p0[0] - c) * f, c + (s.p0[1] - c) * f],
      p1: [c + (s.p1[0] - c) * f, c + (s.p1[1] - c) * f],
      p2: [c + (s.p2[0] - c) * f, c + (s.p2[1] - c) * f],
      w: s.w * Math.sqrt(f),
    };
  });
}

// ---------- mask overlay (for the benchmark page) ----------
function overlayPNG(img, mask) {
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (mask[i]) {
      out[i * 3] = Math.round(img[i * 3] * 0.35 + 255 * 0.65);
      out[i * 3 + 1] = Math.round(img[i * 3 + 1] * 0.35);
      out[i * 3 + 2] = Math.round(img[i * 3 + 2] * 0.35);
    } else {
      out[i * 3] = img[i * 3]; out[i * 3 + 1] = img[i * 3 + 1]; out[i * 3 + 2] = img[i * 3 + 2];
    }
  }
  return encodePNG(SIZE, SIZE, out);
}

// ---------- build the frozen benchmark ----------
const SEED = 20260512;
const tasks = [];
let id = 0;

function makeScene(seed, { wantWater }) {
  const rng = mulberry32(seed);
  const shapes = sampleWater(rng, { wantWater });
  const { img, mask } = renderScene(rng, shapes);
  return { img, mask, shapes, rng };
}

function pushTask(t) {
  t.id = `t${String(++id).padStart(3, '0')}`;
  tasks.push(t);
}

// --- detection tasks (binary; 2 of every 5 are water-free calibration rows) ---
const N_DETECT = 20;
let made = 0, attempt = 0;
while (made < N_DETECT) {
  const seed = SEED + 1000 + attempt * 7;
  attempt++;
  const wantWater = made % 5 >= 2;
  const s = makeScene(seed, { wantWater });
  if (wantWater && fraction(s.mask) < 0.05) continue;
  const check = classifyByBrightness(s.img);
  const agreement = iou(s.mask, check);
  if (agreement < 0.995) throw new Error(`cross-check failed for seed ${seed}: IoU ${agreement}`);
  const t = {
    type: 'detection',
    question:
      'This is a satellite image of a region. Does it contain any standing water (a river, lake, or flooded area)? Answer with exactly one word: yes or no.',
    answer: wantWater ? 'yes' : 'no',
    meta: { seed, water_fraction: +fraction(s.mask).toFixed(4), mask_iou: +agreement.toFixed(4) },
  };
  pushTask(t);
  t.images = [`/tasks/${t.id}.png`];
  writeFileSync(join(OUT, 'tasks', `${t.id}.png`), encodePNG(SIZE, SIZE, s.img));
  writeFileSync(join(OUT, 'tasks', `${t.id}.mask.png`), overlayPNG(s.img, s.mask));
  made++;
}

// --- extent tasks (numeric, tolerance ±8 percentage points) ---
const N_EXTENT = 14;
made = 0; attempt = 0;
while (made < N_EXTENT) {
  const seed = SEED + 2000 + attempt * 11;
  attempt++;
  const s = makeScene(seed, { wantWater: true });
  const f = fraction(s.mask);
  if (f < 0.06) continue;
  const check = classifyByBrightness(s.img);
  const agreement = iou(s.mask, check);
  if (agreement < 0.995) throw new Error(`cross-check failed for seed ${seed}: IoU ${agreement}`);
  const t = {
    type: 'extent',
    question:
      'This is a satellite image of a region. Approximately what percentage of the image area is covered by standing water? Answer with a single number only (0-100), no other text.',
    answer: +(f * 100).toFixed(1),
    tolerance: 8,
    meta: { seed, water_fraction: +f.toFixed(4), mask_iou: +agreement.toFixed(4) },
  };
  pushTask(t);
  t.images = [`/tasks/${t.id}.png`];
  writeFileSync(join(OUT, 'tasks', `${t.id}.png`), encodePNG(SIZE, SIZE, s.img));
  writeFileSync(join(OUT, 'tasks', `${t.id}.mask.png`), overlayPNG(s.img, s.mask));
  made++;
}

// --- change tasks (two dates; increase / decrease / same) ---
const N_CHANGE = 10;
made = 0; attempt = 0;
while (made < N_CHANGE) {
  const seed = SEED + 3000 + attempt * 13;
  attempt++;
  const base = makeScene(seed, { wantWater: true });
  if (fraction(base.mask) < 0.06) continue;
  const dir = ['increase', 'decrease', 'same'][made % 3];
  const fDet = dir === 'increase' ? 1.32 : dir === 'decrease' ? 0.72 : 1.005;
  const shapesB = scaleShapes(base.shapes, fDet);
  const rngB = mulberry32(seed + 1);
  const b = renderScene(rngB, shapesB);
  const fa = fraction(base.mask), fb = fraction(b.mask);
  const delta = (fb - fa) * 100;
  const answer = delta > 3 ? 'increase' : delta < -3 ? 'decrease' : 'same';
  if (answer !== dir) continue;
  const checkA = iou(base.mask, classifyByBrightness(base.img));
  const checkB = iou(b.mask, classifyByBrightness(b.img));
  if (checkA < 0.995 || checkB < 0.995) throw new Error(`cross-check failed for change seed ${seed}`);
  const t = {
    type: 'change',
    question:
      'Image 1 and Image 2 show the same area on two dates. Did the water extent INCREASE, DECREASE, or stay roughly the SAME? Answer with exactly one word: increase, decrease, or same.',
    answer,
    meta: { seed, fraction_a: +fa.toFixed(4), fraction_b: +fb.toFixed(4), delta_pts: +delta.toFixed(2), mask_iou: +Math.min(checkA, checkB).toFixed(4) },
  };
  pushTask(t);
  const tidA = `t${String(id).padStart(3, '0')}`;      // first image id (already assigned)
  const tidB = `t${String(id + 1).padStart(3, '0')}`;  // second image id (reserved)
  t.images = [`/tasks/${tidA}.png`, `/tasks/${tidB}.png`];
  writeFileSync(join(OUT, 'tasks', `${tidA}.png`), encodePNG(SIZE, SIZE, base.img));
  writeFileSync(join(OUT, 'tasks', `${tidA}.mask.png`), overlayPNG(base.img, base.mask));
  writeFileSync(join(OUT, 'tasks', `${tidB}.png`), encodePNG(SIZE, SIZE, b.img));
  writeFileSync(join(OUT, 'tasks', `${tidB}.mask.png`), overlayPNG(b.img, b.mask));
  id++; // consume the reserved second image id
  made++;
}

// write frozen benchmark
mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, 'tasks.json'),
  JSON.stringify({ generated_at: new Date().toISOString(), seed: SEED, count: tasks.length, tasks }, null, 2)
);
console.log(`generated ${tasks.length} tasks -> public/tasks/ (all cross-checks passed, IoU >= 0.995)`);
