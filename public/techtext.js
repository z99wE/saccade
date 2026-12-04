// Vanilla JS StaggeredText ('saccade') on top of GrainMass
(function () {
  const el = document.getElementById('brand-techtext');
  if (!el) return;
  const word = 'saccade';
  el.innerHTML = '';
  el.style.cssText = 'display:flex;align-items:center;justify-content:center;padding:1.5rem 0;position:relative;z-index:2;cursor:pointer;user-select:none;font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:clamp(5rem,16vw,12rem);line-height:1;letter-spacing:-0.03em;color:#000000;';

  const spans = Array.from(word).map((ch, i) => {
    const outer = document.createElement('span');
    outer.style.cssText = 'display:inline-block;overflow:hidden;padding:0.08em 0;';
    const inner = document.createElement('span');
    inner.textContent = ch;
    inner.style.cssText = `display:inline-block;color:#000000;transform:translate3d(0,115%,0);opacity:0;filter:blur(6px);transition:transform 0.68s cubic-bezier(0.22,1,0.36,1) ${i * 0.055}s,opacity 0.58s cubic-bezier(0.22,1,0.36,1) ${i * 0.055}s,filter 0.58s cubic-bezier(0.22,1,0.36,1) ${i * 0.055}s;`;
    outer.appendChild(inner);
    el.appendChild(outer);
    return inner;
  });

  const reveal = () => {
    spans.forEach((s) => { s.style.transform = 'translate3d(0,0,0)'; s.style.opacity = '1'; s.style.filter = 'blur(0px)'; });
  };
  const replay = () => {
    spans.forEach((s) => { s.style.transform = 'translate3d(0,115%,0)'; s.style.opacity = '0'; s.style.filter = 'blur(6px)'; });
    setTimeout(reveal, 40);
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  el.addEventListener('click', replay);
  el.addEventListener('mouseenter', replay);
})();
