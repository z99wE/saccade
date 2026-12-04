// Stipple Gradient (hover) — a fine dithered stipple of the brand gradient that
// fades in only while an element is hovered, with a very slow, subtle fold.
// Light opacity by design; animation runs only while visible. Vanilla canvas,
// no dependencies. Attach via the data-stipple-hover attribute.
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Brand palette: light yellow -> oat -> lavender -> pink (matches the logo mockup)
  var STOPS = [
    [0.0, 255, 249, 196], // #fff9c4
    [0.35, 243, 229, 200], // #f3e5c8
    [0.68, 230, 211, 238], // #e6d3ee
    [1.0, 248, 187, 217], // #f8bbd9
  ];
  function palette(t) {
    t = Math.min(1, Math.max(0, t));
    for (var i = 1; i < STOPS.length; i++) {
      if (t <= STOPS[i][0]) {
        var a = STOPS[i - 1], b = STOPS[i];
        var k = (t - a[0]) / (b[0] - a[0]);
        return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
      }
    }
    return STOPS[STOPS.length - 1].slice(1);
  }

  // 8x8 Bayer matrix — reads as a fine, even stipple
  var BAYER = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
  ];
  var CELL = 5;      // px per stipple cell
  var DOT = 2.2;     // dot size
  var MAX_ALPHA = 0.75;  // peak opacity at full hover — clearly visible
  var FADE_MS = 550;     // hover fade in/out
  var SPEED = 0.00005;   // very slow fold

  function makeLayer(el) {
    var canvas = document.createElement('canvas');
    canvas.className = 'stipple-hover-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    el.prepend(canvas);
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var w = 0, h = 0, cols = 0, rows = 0;
    var level = 0, target = 0, t = 0, last = 0, raf = 0;

    function resize() {
      var r = el.getBoundingClientRect();
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      // CSS sizes the element (100%/100% via stylesheet); only the bitmap is
      // set here, because the CSP blocks inline style attributes.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / CELL);
      rows = Math.ceil(h / CELL);
      if (reduced && level > 0) draw(); // static frame only
    }

    // Slow-folding field: layered sines, soft and breathing
    function field(x, y) {
      var nx = x / cols, ny = y / rows;
      var v = 0.5
        + 0.22 * Math.sin(nx * 4.1 + t * 0.21 + Math.sin(ny * 3.3 - t * 0.13) * 1.4)
        + 0.16 * Math.sin(ny * 5.7 - t * 0.17 + Math.sin(nx * 2.2 + t * 0.09) * 1.2)
        + 0.12 * Math.sin((nx + ny) * 7.3 + t * 0.11);
      return v * 0.5 + 0.5;
    }

    function draw() {
      ctx.clearRect(0, 0, w, h);
      if (level <= 0.004) return;
      for (var gy = 0; gy < rows; gy++) {
        for (var gx = 0; gx < cols; gx++) {
          var v = field(gx, gy);
          var thresh = (BAYER[gy & 7][gx & 7] + 0.5) / 64;
          if (v <= thresh) continue;
          var c = palette(v);
          var a = MAX_ALPHA * level * Math.min(1, (v - thresh) * 4.5);
          ctx.fillStyle = 'rgba(' + (c[0] * 0.72 + 18 | 0) + ',' + (c[1] * 0.72 + 16 | 0) + ',' + (c[2] * 0.72 + 26 | 0) + ',' + a.toFixed(3) + ')';
          ctx.fillRect(gx * CELL + (CELL - DOT) / 2, gy * CELL + (CELL - DOT) / 2, DOT, DOT);
        }
      }
    }

    function loop(now) {
      var dt = Math.min(64, now - last);
      last = now;
      var prev = level;
      level += (target - level) * Math.min(1, dt / FADE_MS);
      if (Math.abs(target - level) < 0.004) level = target;
      t += dt * SPEED; // movement only accrues while the loop runs (hover/fade)
      draw();
      if (level > 0 || target > 0 || prev !== level) {
        raf = requestAnimationFrame(loop);
      } else {
        raf = 0;
        ctx.clearRect(0, 0, w, h);
      }
    }
    function kick(now) {
      last = now;
      if (!raf) raf = requestAnimationFrame(loop);
    }

    el.addEventListener('pointerenter', function (e) {
      target = 1;
      if (reduced) { level = 1; t += 0.001; draw(); return; }
      kick(e.timeStamp || performance.now());
    });
    el.addEventListener('pointerleave', function (e) {
      target = 0;
      if (reduced) { level = 0; ctx.clearRect(0, 0, w, h); return; }
      kick(e.timeStamp || performance.now());
    });

    if (window.ResizeObserver) new ResizeObserver(resize).observe(el);
    else window.addEventListener('resize', resize, { passive: true });
    resize();
  }

  function mount() {
    document.querySelectorAll('[data-stipple-hover]').forEach(makeLayer);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
