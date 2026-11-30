// imagInativ client — benchmark browser + BYOK eval runner + leaderboard.
// API keys are used ONLY in the browser, directly against the provider.

const state = { tasks: [], filter: 'all' };
const $ = (sel) => document.querySelector(sel);

// ---------- providers ----------
const PROVIDERS = {
  openai: { label: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  anthropic: { label: 'Anthropic', defaultModel: 'claude-3-5-sonnet-latest' },
  gemini: { label: 'Gemini', defaultModel: 'gemini-2.0-flash' },
  'workers-ai': { label: 'Workers AI (free baseline)', defaultModel: '@cf/meta/llama-3.2-11b-vision-instruct' },
};

async function fetchDataURL(url) {
  const res = await fetch(url);
  const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// side-by-side composite (used for the single-image Workers AI baseline on change tasks)
async function compositeTwo(dataUrlA, dataUrlB) {
  const [imgA, imgB] = await Promise.all([loadImage(dataUrlA), loadImage(dataUrlB)]);
  const canvas = document.createElement('canvas');
  canvas.width = imgA.width + imgB.width + 8;
  canvas.height = Math.max(imgA.height, imgB.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(imgA, 0, 0);
  ctx.drawImage(imgB, imgA.width + 8, 0);
  return canvas.toDataURL('image/png');
}
const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = src;
  });

function questionFor(task, provider) {
  if (task.type !== 'change' || provider !== 'workers-ai') return task.question;
  return (
    'The LEFT half and the RIGHT half of this image show the same area on two dates (a white divider separates them). ' +
    'Did the water extent INCREASE, DECREASE, or stay roughly the SAME from left to right? Answer with exactly one word: increase, decrease, or same.'
  );
}

async function askProvider(provider, apiKey, model, task) {
  const question = questionFor(task, provider);
  const images = task.images.map(fetchDataURL);

  if (provider === 'openai') {
    const content = [{ type: 'text', text: question }];
    for (const d of await Promise.all(images)) content.push({ type: 'image_url', image_url: { url: d, detail: 'low' } });
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 20 }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error?.message || `OpenAI ${res.status}`);
    return j.choices[0].message.content;
  }

  if (provider === 'anthropic') {
    const content = [];
    for (const d of await Promise.all(images)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: d.split(',')[1] } });
    }
    content.push({ type: 'text', text: question });
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model, max_tokens: 20, messages: [{ role: 'user', content }] }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error?.message || `Anthropic ${res.status}`);
    return j.content[0].text;
  }

  if (provider === 'gemini') {
    const parts = [{ text: question }];
    for (const d of await Promise.all(images)) {
      parts.push({ inline_data: { mime_type: 'image/png', data: d.split(',')[1] } });
    }
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { maxOutputTokens: 20 } }),
      }
    );
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error?.message || `Gemini ${res.status}`);
    return j.candidates[0].content.parts[0].text;
  }

  if (provider === 'workers-ai') {
    const image = task.images.length === 2
      ? await compositeTwo(await fetchDataURL(task.images[0]), await fetchDataURL(task.images[1]))
      : await fetchDataURL(task.images[0]);
    const res = await fetch('/api/baseline', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, image }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error || `Workers AI ${res.status}`);
    return j.text;
  }

  throw new Error(`unknown provider ${provider}`);
}

// ---------- grading ----------
function grade(task, response) {
  const text = (response || '').toLowerCase();
  if (task.type === 'detection') {
    const m = text.match(/\b(yes|no)\b/);
    return m ? m[1] === task.answer : false;
  }
  if (task.type === 'change') {
    const m = text.match(/\b(increase|decrease|same)\b/);
    return m ? m[1] === task.answer : false;
  }
  if (task.type === 'extent') {
    const m = text.match(/-?\d+(\.\d+)?/);
    if (!m) return false;
    return Math.abs(parseFloat(m[0]) - Number(task.answer)) <= (task.tolerance ?? 8);
  }
  return false;
}

// ---------- eval runner ----------
let running = false;

async function runEval(e) {
  e.preventDefault();
  if (running) return;
  const provider = $('#provider').value;
  const apiKey = $('#apikey').value.trim();
  const modelInput = $('#model').value.trim() || PROVIDERS[provider].defaultModel;
  if (provider !== 'workers-ai' && !apiKey) {
    showRunError('This provider needs an API key. It is used only from your browser — or pick Workers AI for the free baseline.');
    return;
  }
  hideRunError();
  running = true;
  $('#run-btn').disabled = true;
  $('#run-btn').textContent = 'Running…';
  $('#run-progress').hidden = false;
  $('#results').hidden = true;

  const tasks = provider === 'workers-ai' ? state.tasks.slice(0, 12) : state.tasks;
  const t0 = performance.now();
  const detail = [];
  let done = 0;

  for (const task of tasks) {
    let response = '', ok = false, error = null;
    try {
      response = await askProvider(provider, apiKey, modelInput, task);
      ok = grade(task, response);
    } catch (err) {
      error = String(err.message || err);
    }
    detail.push({ id: task.id, type: task.type, expected: task.answer, response, ok, error });
    done++;
    const pct = Math.round((done / tasks.length) * 100);
    $('#progress-fill').style.width = pct + '%';
    $('#progress-text').textContent = `${done}/${tasks.length} tasks · model: ${modelInput}`;
  }

  const duration = Math.round(performance.now() - t0);
  const byType = {};
  for (const t of ['detection', 'extent', 'change']) {
    const rows = detail.filter((d) => d.type === t);
    if (rows.length) byType[t] = { total: rows.length, correct: rows.filter((r) => r.ok).length };
  }
  const total = detail.length;
  const correct = detail.filter((r) => r.ok).length;

  // render results
  $('#results').hidden = false;
  $('#results-title').textContent = `${PROVIDERS[provider].label} · ${modelInput} — ${(100 * correct / total).toFixed(1)}% overall`;
  $('#results-table').innerHTML = resultRows(byType, total, correct, true);
  const failures = detail.filter((r) => r.error);
  $('#results-note').textContent = failures.length
    ? `${failures.length} task(s) errored — first: ${failures[0].error}`
    : `Graded in ${(duration / 1000).toFixed(1)}s · answers graded by arithmetic against mask-derived references.`;

  // store run
  try {
    await fetch('/api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: PROVIDERS[provider].label, model: modelInput, total, correct, by_type: byType, duration_ms: duration }),
    });
    loadLeaderboard();
  } catch {
    /* leaderboard storage is best-effort */
  }

  running = false;
  $('#run-btn').disabled = false;
  $('#run-btn').textContent = 'Run 44 tasks';
}

function pct(correct, total) {
  return total ? (100 * correct / total).toFixed(1) + '%' : '—';
}

function resultRows(byType, total, correct, dark) {
  const row = (label, c, t) =>
    `<tr><td>${label}</td><td class="${c / t >= 0.7 ? 'score-good' : c / t < 0.4 ? 'score-low' : ''}">${pct(c, t)}</td><td>${c}/${t}</td></tr>`;
  let html = `<tr><th>Capability</th><th>Accuracy</th><th>Correct</th></tr>`;
  html += `<tr><td><strong>Overall</strong></td><td>${pct(correct, total)}</td><td>${correct}/${total}</td></tr>`;
  if (dark) {
    for (const t of ['detection', 'extent', 'change']) {
      const v = byType[t];
      if (v) html += row(t, v.correct, v.total);
    }
  }
  return html;
}

function showRunError(msg) {
  const el = $('#run-error');
  el.textContent = msg;
  el.hidden = false;
}
function hideRunError() {
  $('#run-error').hidden = true;
}

// ---------- benchmark browser ----------
function renderBenchmark() {
  const grid = $('#bench-grid');
  const tasks = state.tasks.filter((t) => state.filter === 'all' || t.type === state.filter);
  grid.innerHTML = tasks
    .map(
      (t) => `
    <div class="bench-card">
      <span class="task-chip">${t.type}</span>
      <img src="${t.images[0]}" alt="${t.type} task ${t.id}" loading="lazy"
           data-task="${t.id}" title="Click to toggle the verified ground-truth mask">
      <p class="q">${t.question}</p>
      <p class="a caption">REFERENCE: <strong>${t.answer}</strong>${t.tolerance ? ` ±${t.tolerance}` : ''}</p>
    </div>`
    )
    .join('');

  grid.querySelectorAll('img[data-task]').forEach((img) => {
    img.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === img.dataset.task);
      const current = img.getAttribute('src');
      const other = current.endsWith('mask.png') ? task.images[0] : task.images[0].replace('.png', '.mask.png');
      img.setAttribute('src', other);
    });
  });
}

document.querySelectorAll('.bench-filter').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bench-filter').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    renderBenchmark();
  });
});

// ---------- leaderboard ----------
async function loadLeaderboard() {
  const body = $('#leaderboard-body');
  try {
    const res = await fetch('/api/runs');
    const { runs } = await res.json();
    if (!runs.length) {
      body.innerHTML = '<tr><td colspan="7" class="body-sm">No runs yet — be the first: run your model above.</td></tr>';
      return;
    }
    const sorted = [...runs].sort((a, b) => b.correct / b.total - a.correct / a.total);
    body.innerHTML = sorted
      .map((r) => {
        const bt = typeof r.by_type === 'string' ? JSON.parse(r.by_type) : r.by_type || {};
        const overall = 100 * r.correct / r.total;
        return `<tr>
          <td><strong>${escapeHtml(r.model)}</strong></td>
          <td>${escapeHtml(r.provider)}</td>
          <td class="${overall >= 70 ? 'score-good' : overall < 40 ? 'score-low' : ''}">${overall.toFixed(1)}%</td>
          <td>${pct(bt.detection?.correct, bt.detection?.total)}</td>
          <td>${pct(bt.extent?.correct, bt.extent?.total)}</td>
          <td>${pct(bt.change?.correct, bt.change?.total)}</td>
          <td class="body-sm">${new Date(r.created_at).toISOString().slice(0, 16).replace('T', ' ')}</td>
        </tr>`;
      })
      .join('');
  } catch {
    body.innerHTML = '<tr><td colspan="7" class="body-sm">Leaderboard unavailable right now.</td></tr>';
  }
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- init ----------
(async function init() {
  const res = await fetch('/tasks.json');
  const data = await res.json();
  state.tasks = data.tasks;
  renderBenchmark();
  loadLeaderboard();
  $('#run-form').addEventListener('submit', runEval);
})();
