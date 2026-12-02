// Render the synthetic dermoscopy training dataset as real PNGs + JSONL.
//
// Same seeded geometry as public/synthetic.mjs (imported directly — the
// ground-truth rules are the app's own task rules), rasterized headlessly
// in Node: no browser, no canvas, no GPU, no image model.
//
//   node scripts/render-synthetic-dataset.mjs [count] [outdir]
//
// Output: <outdir>/images/s00001f0.png … + <outdir>/train.jsonl
// (JSONL rows: {image, question, answer} — chat-ready SFT format.)

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paramsFor, metricsFor, maskRaster, W, H } from '../public/synthetic.mjs';
import { encodePNG } from './lib/png.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = parseInt(process.argv[2] ?? '2000', 10);
const OUT = process.argv[3] ?? join(ROOT, 'dataset');
const IMG_DIR = join(OUT, 'images');

// deterministic per-pixel noise, independent of canvas
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shadeRGB(f, tone) {
  return [
    Math.min(255, Math.round(78 * f * tone)),
    Math.min(255, Math.round(46 * f * tone)),
    Math.min(255, Math.round(38 * f * tone)),
  ];
}

// headless renderer: skin base + noise + lesion colored by normalized radius
function render(p, m) {
  const { mask } = maskRaster(p);
  const rgb = new Uint8Array(W * H * 3);
  const base = [214, 172, 148].map((c) => Math.min(255, Math.round(c * p.tone)));
  const rnd = mulberry32(Math.round(p.cx * 1000) ^ Math.round(p.cy * 977));
  const pig = [0.85, 1.15, 0.55];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let r = base[0], g = base[1], b = base[2];
      if (mask[i]) {
        const dx = x + 0.5 - p.cx, dy = y + 0.5 - p.cy;
        const d = Math.hypot(dx, dy) / p.base;                    // 0..~1.3
        const ring = Math.min(0.999, d);                          // center → edge
        let f;
        if (p.shades === 1) f = 0.55 + 0.6 * (1 - ring);          // dark center, pale edge
        else {
          // shade bands: inner third darkest, mid band, outer rim pale
          const band = p.shades === 2 ? (ring < 0.5 ? 1 : 0) : (ring < 0.34 ? 0 : ring < 0.72 ? 1 : 2);
          f = pig[band] * (1.1 - 0.25 * ring);
        }
        const s = shadeRGB(f, p.tone);
        r = s[0]; g = s[1]; b = s[2];
      }
      const n = (rnd() - 0.5) * 14;
      rgb[i * 3] = Math.max(0, Math.min(255, Math.round(r + n)));
      rgb[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(g + n * 0.7)));
      rgb[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(b + n * 0.5)));
    }
  }
  return rgb;
}

// ---- main ----
mkdirSync(IMG_DIR, { recursive: true });
mkdirSync(join(OUT, 'masks'), { recursive: true });
const rows = [];
let seed = 1;
const t0 = Date.now();
while (rows.length < COUNT && seed < 1_000_000) {
  for (let family = 0; family < 5 && rows.length < COUNT; family++) {
    const t = (await import('../public/synthetic.mjs')).taskFor(seed, family);
    if (!t) continue;
    const p = paramsFor(seed);
    const m = metricsFor(p);
    const file = `s${String(seed).padStart(6, '0')}f${family}.png`;
    writeFileSync(join(IMG_DIR, file), encodePNG(W, H, render(p, m)));
    // lesion mask as grayscale PNG — consumed by the SDXL texture pass, which
    // repaints ONLY inside the mask so the ground-truth geometry is preserved
    const { mask: msk } = maskRaster(p);
    const grayRgb = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      const v = msk[i] ? 255 : 0;
      grayRgb[i * 3] = v; grayRgb[i * 3 + 1] = v; grayRgb[i * 3 + 2] = v;
    }
    writeFileSync(join(OUT, 'masks', file), encodePNG(W, H, grayRgb));
    rows.push({ image: `images/${file}`, question: t.question, answer: String(t.answer), type: t.type, seed, family });
  }
  seed++;
}
writeFileSync(join(OUT, 'train.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(`rendered ${rows.length} labeled images -> ${OUT} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
