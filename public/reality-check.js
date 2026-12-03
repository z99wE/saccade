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
    const cases = (data.tasks || []).filter((t) => t.type === 'triage').slice(0, 3);
    const tabs = document.getElementById('rc-tabs');
    const img = document.getElementById('rc-img');
    const desc = document.getElementById('rc-desc');
    if (!cases.length || !tabs || !img || !desc) return;

    const show = (i) => {
      const c = cases[i];
      img.src = c.images[0];
      img.alt = 'Clinical skin lesion case ' + (i + 1);
      const label =
        c.answer === 'yes'
          ? 'Melanoma (confirmed by dermatologist)'
          : 'Benign / Not melanoma (confirmed by dermatologist)';
      desc.textContent = '';
      const qStrong = document.createElement('strong');
      qStrong.textContent = 'Question: ';
      const aStrong = document.createElement('strong');
      aStrong.textContent = "Doctor's answer: ";
      desc.append(qStrong, '"' + c.question + '"', document.createElement('br'), aStrong, label);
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
