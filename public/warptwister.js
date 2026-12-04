// Lightweight vanilla JS Warp Twister (twisting tube of haze & drifting dust in Saccade brand colors)
(function () {
  const stage = document.getElementById('grain-mass-stage');
  if (!stage || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;';
  stage.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dust = Array.from({ length: 160 }, (_, i) => ({
    a: (i / 160) * Math.PI * 2,
    r: 0.15 + (i % 9) * 0.08,
    z: (i % 20) / 20,
    s: 0.8 + (i % 3) * 0.6,
    col: i % 3 === 0 ? 'rgba(214,69,112,0.28)' : i % 3 === 1 ? 'rgba(34,28,51,0.18)' : 'rgba(205,211,242,0.45)'
  }));

  function frame(t) {
    const w = canvas.width = Math.max(1, stage.clientWidth);
    const h = canvas.height = Math.max(1, stage.clientHeight);
    ctx.clearRect(0, 0, w, h);
    const time = t * 0.0005;
    for (const p of dust) {
      p.z = (p.z + 0.0018) % 1;
      const twist = p.a + time + p.z * 3.2;
      const rx = Math.cos(twist) * p.r * w * 0.42;
      const ry = Math.sin(twist) * p.r * h * 0.55;
      const x = w * 0.5 + rx * (0.4 + p.z * 0.8);
      const y = h * 0.5 + ry * (0.4 + p.z * 0.8);
      ctx.fillStyle = p.col;
      ctx.beginPath();
      ctx.arc(x, y, p.s * (0.6 + p.z), 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
