// Vanilla JS StaggeredText ('saccade') on top of GrainMass.
// Class-based styling only: the CSP (style-src 'self') blocks inline styles,
// so per-letter delays are done with :nth-child rules in styles.css and the
// reveal state is a single .is-in class on the container.
(function () {
  const el = document.getElementById('brand-techtext');
  if (!el) return;
  const word = 'saccade';
  el.innerHTML = '';
  el.classList.add('techtext');

  word.split('').forEach((ch) => {
    const outer = document.createElement('span');
    outer.className = 'techtext-outer';
    outer.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('span');
    inner.className = 'techtext-inner';
    inner.textContent = ch;
    outer.appendChild(inner);
    el.appendChild(outer);
  });

  const reveal = () => el.classList.add('is-in');
  const replay = () => {
    el.classList.remove('is-in');
    setTimeout(reveal, 40);
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  el.addEventListener('click', replay);
})();
