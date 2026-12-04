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
    const mel = all.filter((t) => t.type === 'triage' && t.answer === 'yes').slice(0, 2);
    const ben = all.filter((t) => t.type === 'triage' && t.answer === 'no').slice(0, 2);
    const ext = all.filter((t) => t.type === 'extent').slice(0, 1);
    const cases = [...mel, ...ben, ...ext].slice(0, 5);
    const tabs = document.getElementById('rc-tabs');
    const img = document.getElementById('rc-img');
    const desc = document.getElementById('rc-desc');
    if (!cases.length || !tabs || !img || !desc) return;

    const show = (i) => {
      const c = cases[i];
      img.src = c.images[0];
      img.alt = 'Clinical skin lesion case ' + (i + 1);
      const label = c.type === 'extent'
        ? `${c.answer}% lesion coverage (expert segmentation mask)`
        : c.answer === 'yes'
          ? 'Melanoma (confirmed by dermatologist)'
          : 'Benign / Not melanoma (confirmed by dermatologist)';
      desc.textContent = '';
      const aiSamples = [
        'No answer returned by z-ai/glm-5.4 (missed this melanoma)',
        'No answer returned by z-ai/glm-5.4 (missed this melanoma)',
        'No answer returned by z-ai/glm-5.4 (failed to clear benign mole)',
        'No answer returned by z-ai/glm-5.4 (failed to clear benign mole)',
        '75% predicted by z-ai/glm-5.4 (off by 14.7 points from 60.3% mask)',
      ];
      const shortQ = c.type === 'extent'
        ? 'What percentage of the photo does this skin lesion cover?'
        : 'Is this skin lesion melanoma? (Answer: yes or no)';
      const qStrong = document.createElement('strong');
      qStrong.textContent = 'Question: ';
      const aStrong = document.createElement('strong');
      aStrong.textContent = "Doctor's answer: ";
      const aiStrong = document.createElement('strong');
      aiStrong.textContent = "AI's answer: ";
      desc.append(
        qStrong, shortQ,
        document.createElement('br'),
        aStrong, label,
        document.createElement('br'),
        aiStrong, aiSamples[i] || 'No answer returned'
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
