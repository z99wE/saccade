// Stipple Gradient — the app "skin": a slow-folding brand gradient dithered
// into fine ordered-dither stipple dots. Kept at very low opacity, always
// subtle. Vanilla canvas, no dependencies.
(function () {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    // Render a single static frame only.
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;opacity:0.55;';
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Brand palette: light yellow -> oat -> lavender -> pink (matches the logo mockup)
  const STOPS = [
    [0.0, 255, 249, 196], // #fff9c4
    [0.35, 243, 229, 200], // #f3e5c8
    [0.68, 230, 211, 238], // #e6d3ee
    [1.0, 248, 187, 217], // #f8bbd9
  ];
  function palette(t) {
    t = Math.min(1, Math.max(0, t));
    for (let i = 1; i < STOPS.length; i++) {
      if (t <= STOPS[i][0]) {
        const [t0, r0, g0, b0] = STOPS[i - 1];
        const [t1, r1, g1, b1] = STOPS[i];
        const k = (t - t0) / (t1 - t0);
        return [r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k];
      }
    }
    return STOPS[STOPS.length - 1].slice(1);
  }

  // 8x8 Bayer matrix — ordered dithering reads as fine, even stipple
  const BAYER = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
  ];
  const CELL = 7; // px per stipple cell
  const DOT = 2.1; // dot size
  const MAX_ALPHA = 0.16; // very low opacity, subtle

  let cols = 0, rows = 0;
  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    cols = Math.ceil(canvas.width / CELL);
    rows = Math.ceil(canvas.height / CELL);
  }
  window.addEventListener('resize', resize, { passive: true });
  resize();

  // Slow-folding field: layered sines give a soft, slowly breathing gradient
  function field(x, y, t) {
    const nx = x / cols, ny = y / rows;
    let v = 0.5
      + 0.22 * Math.sin(nx * 4.1 + t * 0.21 + Math.sin(ny * 3.3 - t * 0.13) * 1.4)
      + 0.16 * Math.sin(ny * 5.7 - t * 0.17 + Math.sin(nx * 2.2 + t * 0.09) * 1.2)
      + 0.12 * Math.sin((nx + ny) * 7.3 + t * 0.11);
    return v * 0.5 + 0.5; // normalize to 0..1
  }

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function draw(t) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const v = field(gx, gy, t);
        const thresh = (BAYER[gy & 7][gx & 7] + 0.5) / 64;
        if (v <= thresh) continue; // dither: skip cell
        const [r, g, b] = palette(v);
        // Ink-tinted brand dots keep it subtle on the light canvas
        const a = MAX_ALPHA * Math.min(1, (v - thresh) * 2.2);
        ctx.fillStyle = 'rgba(' + (r * 0.55 + 30 | 0) + ',' + (g * 0.55 + 28 | 0) + ',' + (b * 0.55 + 40 | 0) + ',' + a.toFixed(3) + ')';
        ctx.fillRect(gx * CELL + (CELL - DOT) / 2, gy * CELL + (CELL - DOT) / 2, DOT, DOT);
      }
    }
  }

  if (reduced) {
    draw(0);
    return;
  }
  function tick(now) {
    draw(now * 0.00006); // slow fold
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
