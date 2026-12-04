// Subtle brand-aligned Terminal Rain revealed only around the pointer on negative space
(function () {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:0;opacity:0;transition:opacity 300ms ease;';
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const glyphs = 'ABCD01+·';
  let cols = 0, drops = [], mx = -999, my = -999;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    cols = Math.ceil(canvas.width / 22);
    drops = Array.from({ length: cols }, () => Math.random() * (canvas.height / 22));
  }
  window.addEventListener('resize', resize, { passive: true });
  resize();

  window.addEventListener('pointermove', (e) => {
    mx = e.clientX; my = e.clientY;
    canvas.style.opacity = '1';
  }, { passive: true });
  document.addEventListener('pointerleave', () => { canvas.style.opacity = '0'; });

  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (mx > 0 && my > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(mx, my, 170, 0, Math.PI * 2);
      ctx.clip();
      ctx.font = '13px "JetBrains Mono", monospace';
      for (let i = 0; i < cols; i++) {
        const x = i * 22;
        if (Math.abs(x - mx) > 180) continue;
        const y = drops[i] * 22;
        const ch = glyphs[Math.floor(Math.random() * glyphs.length)];
        ctx.fillStyle = i % 5 === 0 ? 'rgba(214,69,112,0.16)' : i % 3 === 0 ? 'rgba(28,124,84,0.14)' : 'rgba(34,28,51,0.12)';
        ctx.fillText(ch, x, y);
        drops[i] = y > canvas.height ? 0 : drops[i] + 0.35;
      }
      ctx.restore();
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
