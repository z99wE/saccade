// Lightweight vanilla JS TechText wordmark + Grain Mass particle silk
(function () {
  const stage = document.getElementById('grain-mass-stage');
  if (stage && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    const bg = document.createElement('canvas');
    bg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;';
    stage.prepend(bg);
    const bctx = bg.getContext('2d');
    const pts = Array.from({ length: 220 }, (_, i) => ({
      x: Math.random(), y: (i % 14) / 14,
      r: 1.1 + (i % 3) * 0.5,
      vx: 0.0005 + (i % 5) * 0.00018,
      phase: (i % 14) * 0.45,
      col: i % 2 === 0 ? 'rgba(255,131,130,0.65)' : 'rgba(255,220,192,0.6)'
    }));
    const drawBg = (t) => {
      const w = bg.width = Math.max(1, stage.clientWidth);
      const h = bg.height = Math.max(1, stage.clientHeight);
      bctx.clearRect(0, 0, w, h);
      for (const p of pts) {
        p.x = (p.x + p.vx) % 1;
        const py = ((p.y + Math.sin(t * 0.001 + p.phase) * 0.04 + 1) % 1) * h;
        bctx.fillStyle = p.col;
        bctx.beginPath();
        bctx.arc(p.x * w, py, p.r, 0, Math.PI * 2);
        bctx.fill();
      }
      requestAnimationFrame(drawBg);
    };
    requestAnimationFrame(drawBg);
  }
  const el = document.getElementById('brand-techtext');
  if (!el) return;
  const text = 'saccade.';
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  el.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let activeIdx = -1;
  const offsets = new Array(text.length).fill(0);
  const vels = new Array(text.length).fill(0);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function draw() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const size = Math.min(72, Math.max(36, w / 8));
    ctx.font = `700 ${size}px Inter, sans-serif`;
    ctx.textBaseline = 'middle';
    const totalW = ctx.measureText(text).width;
    let x = (w - totalW) / 2;
    const y = h / 2;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const cw = ctx.measureText(ch).width;
      const cy = y + offsets[i];
      if (i === activeIdx) {
        ctx.strokeStyle = '#221c33';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 2]);
        ctx.strokeText(ch, x, cy);
        ctx.setLineDash([]);
        ctx.strokeStyle = '#d64570';
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 3, cy - size * 0.45, cw + 6, size * 0.9);
      } else {
        ctx.fillStyle = (i === 4 || ch === '.') ? '#d64570' : '#16181a';
        ctx.fillText(ch, x, cy);
      }
      x += cw;
    }
  }

  let raf = 0;
  function tick() {
    let moving = false;
    for (let i = 0; i < text.length; i++) {
      if (Math.abs(offsets[i]) > 0.1 || Math.abs(vels[i]) > 0.1) {
        vels[i] += (-280 * offsets[i] - 18 * vels[i]) * 0.016;
        offsets[i] += vels[i] * 0.016;
        moving = true;
      } else {
        offsets[i] = 0;
        vels[i] = 0;
      }
    }
    draw();
    if (moving) raf = requestAnimationFrame(tick);
    else raf = 0;
  }

  el.addEventListener('pointermove', (e) => {
    const rect = el.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const size = Math.min(72, Math.max(36, rect.width / 8));
    ctx.font = `700 ${size}px Inter, sans-serif`;
    const totalW = ctx.measureText(text).width;
    let x = (rect.width - totalW) / 2;
    let hit = -1;
    for (let i = 0; i < text.length; i++) {
      const cw = ctx.measureText(text[i]).width;
      if (px >= x && px <= x + cw) { hit = i; break; }
      x += cw;
    }
    if (hit !== activeIdx) { activeIdx = hit; draw(); }
  });
  el.addEventListener('pointerleave', () => { activeIdx = -1; draw(); });
  el.addEventListener('click', () => {
    if (reduce || activeIdx < 0) return;
    vels[activeIdx] -= 220;
    if (!raf) raf = requestAnimationFrame(tick);
  });
  new ResizeObserver(draw).observe(el);
  requestAnimationFrame(draw);
  window.addEventListener('load', draw);
  draw();
})();
