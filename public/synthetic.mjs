// ============================================================
// Saccade synthetic dermoscopy generator — deterministic, no ML.
//
// A lesion is defined by seeded parameters (pure math). The ground
// truth for every question is derived from those parameters (and the
// exactly-reproducible rasterization of the lesion boundary), so
// reference answers are correct BY CONSTRUCTION — no labels, no judge.
//
// Same seed → same image and same answer everywhere, browser or Node.
// Ambiguous parameter regions are EXCLUDED at task-emission time, so a
// model is never graded on a question whose answer is not visually
// unambiguous. Task space: 100,000 seeds × 5 families.
// ============================================================

export const W = 256;
export const H = 256;

// ---- deterministic PRNG (mulberry32) ----
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- lesion boundary: r(theta) = base * (1 + wobble) ----
export function paramsFor(seed) {
  const r = mulberry32(seed * 2654435761);
  const cx = 88 + r() * 80;            // lesion center
  const cy = 88 + r() * 80;
  const base = 26 + r() * 34;          // mean radius px
  const k1 = 3 + Math.floor(r() * 3);  // wobble harmonic 1
  const k2 = 6 + Math.floor(r() * 5);  // wobble harmonic 2
  const p1 = r() * Math.PI * 2;
  const p2 = r() * Math.PI * 2;
  const amp1 = r() * 0.22;             // wobble amplitudes (fraction of base)
  const amp2 = r() * 0.12;
  const irregular = amp1 * 1.0 + amp2 * 0.6; // composite border-irregularity score
  const shades = 1 + Math.floor(r() * 3);    // 1..3 pigment shades
  const skew = (r() - 0.5) * 0.9;            // left/right growth asymmetry
  const tone = 0.85 + r() * 0.25;            // skin tone multiplier
  const speckle = 0.02 + r() * 0.08;
  return { cx, cy, base, k1, k2, p1, p2, amp1, amp2, irregular, shades, skew, tone, speckle };
}

export function radiusAt(p, theta) {
  return p.base * (1 + p.amp1 * Math.sin(p.k1 * theta + p.p1) + p.amp2 * Math.sin(p.k2 * theta + p.p2));
}

// skew: the right half of the lesion grows by (1+skew/2), left by (1-skew/2)
export function radiusAtSkew(p, theta) {
  const dir = Math.cos(theta) >= 0 ? 1 : -1;
  return radiusAt(p, theta) * (1 + dir * p.skew / 2);
}

// ---- exact mask rasterization (the answer key's geometry) ----
export function maskRaster(p) {
  const mask = new Uint8Array(W * H);
  let left = 0, right = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - p.cx, dy = y + 0.5 - p.cy;
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) { mask[y * W + x] = 1; right++; continue; }
      const theta = Math.atan2(dy, dx);
      if (d <= radiusAtSkew(p, theta)) {
        mask[y * W + x] = 1;
        if (dx >= 0) right++; else left++;
      }
    }
  }
  return { mask, left, right };
}

// reference answers, exact by construction
export function metricsFor(p) {
  const { left, right } = maskRaster(p);
  const lesion = left + right;
  const areaPct = +((100 * lesion) / (W * H)).toFixed(1);
  const asymIndex = lesion ? Math.abs(left - right) / lesion : 0;
  return {
    areaPct,                                  // extent answer
    asymIndex: +asymIndex.toFixed(4),
    asymmetric: asymIndex > 0.18,             // question answer (see exclusion zones below)
    irregular: p.irregular > 0.13,
    shades: p.shades,
    triage: (p.irregular > 0.13 ? 1 : 0) + (asymIndex > 0.18 ? 1 : 0) + (p.shades >= 2 ? 1 : 0) >= 3,
  };
}

// ---- task families ----
// Each family returns null when the seed sits in an ambiguous parameter
// region — the caller moves on to the next seed. This is what keeps every
// shipped task visually unambiguous.
export function taskFor(seed, family) {
  const p = paramsFor(seed);
  const m = metricsFor(p);
  const id = `s${seed}f${family}`;
  if (family === 0) {
    if (m.areaPct < 2.5 || m.areaPct > 45) return null;
    return { id, seed, family, type: 'extent', question:
      'This is a synthetic dermoscopy-style image of a skin lesion. Approximately what percentage of the image area does the lesion (the pigmented region) cover? Answer with a single number only (0-100), no other text.',
      answer: m.areaPct, tolerance: 5, meta: { source: 'synthetic', method: 'ground truth by construction (seeded geometry)' } };
  }
  if (family === 1) {
    if (m.asymIndex > 0.08 && m.asymIndex <= 0.28) return null; // exclusion zone
    return { id, seed, family, type: 'asymmetry', question:
      'This is a synthetic dermoscopy-style image of a skin lesion. Is the lesion roughly symmetric about its vertical axis, or clearly asymmetric (one side markedly larger)? Answer with exactly one word: symmetric or asymmetric.',
      answer: m.asymmetric ? 'asymmetric' : 'symmetric', meta: { source: 'synthetic', method: 'ground truth by construction (seeded geometry)' } };
  }
  if (family === 2) {
    if (p.irregular > 0.06 && p.irregular <= 0.20) return null; // exclusion zone
    return { id, seed, family, type: 'border', question:
      'This is a synthetic dermoscopy-style image of a skin lesion. Does the lesion have an irregular, wavy border, or a smooth round/oval one? Answer with exactly one word: irregular or smooth.',
      answer: m.irregular ? 'irregular' : 'smooth', meta: { source: 'synthetic', method: 'ground truth by construction (seeded geometry)' } };
  }
  if (family === 3) {
    return { id, seed, family, type: 'color', question:
      'This is a synthetic dermoscopy-style image of a skin lesion. How many distinct pigment shades does the lesion show? Answer with exactly one word: one, two, or three.',
      answer: ['one', 'two', 'three'][p.shades - 1], meta: { source: 'synthetic', method: 'ground truth by construction (seeded geometry)' } };
  }
  // family 4 — ABCD-style triage: suspicious = irregular AND asymmetric AND multi-shade
  const score = (p.irregular > 0.13 ? 1 : 0) + (m.asymIndex > 0.18 ? 1 : 0) + (p.shades >= 2 ? 1 : 0);
  if (score === 2) return null; // genuinely borderline — exclude
  return { id, seed, family, type: 'triage', question:
    'This is a synthetic dermoscopy-style image of a skin lesion. Using the ABCD rule (asymmetry, border irregularity, color variegation), is this lesion SUSPICIOUS? Answer with exactly one word: yes or no.',
    answer: score === 3 ? 'yes' : 'no', meta: { source: 'synthetic', method: 'ground truth by construction (seeded geometry)' } };
}

// deterministic scan: the first `count` unambiguous tasks from seeds 1..maxSeed
// family = seed % 5 — this IS the certified slice, same everywhere, forever.
export function certifiedSlice(count = 200, maxSeed = 100000) {
  const out = [];
  for (let seed = 1; seed <= maxSeed && out.length < count; seed++) {
    const t = taskFor(seed, seed % 5);
    if (t) out.push(t);
  }
  return out;
}

// ---- rendering (browser canvas; pure function of params) ----
export function drawScene(canvas, p, m) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  // skin base + noise
  const base = [214, 172, 148].map((c) => Math.min(255, Math.round(c * p.tone)));
  ctx.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
  ctx.fillRect(0, 0, W, H);
  const rnd = mulberry32(Math.round(p.cx * 1000) ^ Math.round(p.cy * 977));
  for (let i = 0; i < 2200; i++) {
    const x = rnd() * W, y = rnd() * H;
    const d = (rnd() - 0.5) * 18 * (1 - p.speckle);
    ctx.fillStyle = `rgba(${base[0] + d},${base[1] + d * 0.7},${base[2] + d * 0.5},0.25)`;
    ctx.fillRect(x, y, 1.6, 1.6);
  }
  // lesion polygon from the exact boundary
  ctx.beginPath();
  for (let i = 0; i <= 720; i++) {
    const th = (i / 720) * Math.PI * 2;
    const r = radiusAtSkew(p, th);
    const x = p.cx + r * Math.cos(th), y = p.cy + r * Math.sin(th);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const shade = (f) => `rgb(${Math.round(78 * f * p.tone)},${Math.round(46 * f * p.tone)},${Math.round(38 * f * p.tone)})`;
  const pig = [0.85, 1.15, 0.55]; // shade tones, darkest last-ish
  const g = ctx.createRadialGradient(p.cx, p.cy, 2, p.cx, p.cy, p.base * 1.4);
  for (let s = 0; s < p.shades; s++) g.addColorStop(s / Math.max(1, p.shades - 1 || 1), shade(pig[s % pig.length]));
  ctx.fillStyle = p.shades === 1 ? shade(pig[0]) : g;
  ctx.fill();
  // crisp boundary line — reads as a dermoscopy edge, not a sticker
  ctx.strokeStyle = 'rgba(40,18,12,0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // shade blotches for multi-shade lesions (soft, clipped inside the boundary)
  if (p.shades >= 2) {
    ctx.save();
    ctx.clip(); // clip to the lesion path so nothing smears outside
    const rnd2 = mulberry32(Math.round(p.base * 733));
    for (let b = 0; b < (p.shades - 1) * 5; b++) {
      const th = rnd2() * Math.PI * 2;
      const rr = rnd2() * radiusAtSkew(p, th) * 0.7;
      const x = p.cx + rr * Math.cos(th), y = p.cy + rr * Math.sin(th);
      const r = 8 + rnd2() * 16;
      const bg = ctx.createRadialGradient(x, y, 0, x, y, r);
      const f = b % 2 === 0 ? 0.5 : 1.3;
      bg.addColorStop(0, shade(f));
      bg.addColorStop(1, shade(f).replace('rgb', 'rgba').replace(')', ',0)'));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // soft central depth so the lesion doesn't read as a flat sticker
    const dg = ctx.createRadialGradient(p.cx, p.cy, 0, p.cx, p.cy, p.base * 1.1);
    dg.addColorStop(0, 'rgba(20,8,6,0.30)');
    dg.addColorStop(1, 'rgba(20,8,6,0)');
    ctx.fillStyle = dg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  // speckled pigment network
  ctx.fillStyle = 'rgba(30,14,10,0.35)';
  for (let i = 0; i < Math.floor(p.speckle * 900); i++) {
    const th = rnd() * Math.PI * 2;
    const rr = rnd() * radiusAtSkew(p, th) * 0.85;
    ctx.fillRect(p.cx + rr * Math.cos(th), p.cy + rr * Math.sin(th), 1.4, 1.4);
  }
  return m;
}
