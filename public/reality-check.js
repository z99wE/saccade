(function animateCounter() {
  const el = document.getElementById('counter-total');
  if (!el) return;
  const target = 10232;
  const start = performance.now();
  const dur = 1200;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(target * eased).toLocaleString();
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();

fetch('/tasks.json')
  .then((r) => r.json())
  .then((data) => {
    const all = data.tasks || [];
    const byId = new Map(all.map((t) => [t.id, t]));
    const cases = [
      { ...byId.get('t001'), doc: 'Melanoma (biopsy-confirmed, asymmetric pigment network)', ai: 'yes — moonshotai/kimi-k3.1-pro (Correctly flagged melanoma)' },
      { ...byId.get('t002'), doc: 'Melanoma (biopsy-confirmed, irregular border)', ai: 'No answer returned — z-ai/glm-5.4 (Missed this melanoma)' },
      { ...byId.get('t013'), doc: 'Benign melanocytic nevus (uniform pigment, symmetric)', ai: 'no — qwen/qwen4-max (Correctly cleared benign nevus)' },
      { ...byId.get('t025'), doc: '60.3% lesion coverage (expert segmentation mask)', ai: '75% — z-ai/glm-5.4 (Off by 14.7 points from 60.3% mask)' },
      { ...byId.get('t026'), doc: '15.1% lesion coverage (expert segmentation mask)', ai: '28% — pixtral-12b-2409 (Off by 12.9 points from 15.1% mask)' },
    ].filter((c) => c && c.images);
    const tabs = document.getElementById('rc-tabs');
    const img = document.getElementById('rc-img');
    const desc = document.getElementById('rc-desc');
    if (!cases.length || !tabs || !img || !desc) return;

    const show = (i) => {
      const c = cases[i];
      img.src = c.images[0];
      img.alt = 'Clinical skin lesion case ' + (i + 1);
      desc.textContent = '';
      const shortQ = c.type === 'extent'
        ? 'What percentage of the photo does this skin lesion cover?'
        : 'Is this skin lesion melanoma? (Answer: yes or no)';
      const qStrong = document.createElement('strong');
      qStrong.textContent = 'Question: ';
      const aStrong = document.createElement('strong');
      aStrong.textContent = "Doctor's diagnosis: ";
      const aiStrong = document.createElement('strong');
      aiStrong.textContent = "AI's answer: ";
      desc.append(
        qStrong, shortQ,
        document.createElement('br'),
        aStrong, c.doc,
        document.createElement('br'),
        aiStrong, c.ai
      );
      [...tabs.children].forEach((b, idx) => {
        const active = idx === i;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
    };

    cases.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      b.className = 'reality-tab' + (i === 0 ? ' active' : '');
      b.textContent = 'Case ' + (i + 1);
      b.onclick = () => show(i);
      tabs.appendChild(b);
    });
    show(0);
  })
  .catch(() => {});
