// imagInativ client — benchmark browser + BYOK eval runner + leaderboard.
// API keys are used ONLY in the browser, directly against the provider.
// Grading lives in /grader.mjs (shared with the node:test suite).

import { grade, summarize } from '/grader.mjs';

const state = { tasks: [], filter: 'all', set: 'all', turnstileSiteKey: null, turnstileToken: null };
const $ = (sel) => document.querySelector(sel);

// ============================================================
// ASCII animations — pure-text, zero bytes of imagery, reduced-motion aware
// ============================================================
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function playAscii(el, frames, intervalMs) {
  if (!el) return;
  let i = 0;
  let timer = null;
  const show = () => { el.textContent = frames[i]; };
  const start = () => {
    if (!timer && !REDUCED && frames.length > 1) {
      timer = setInterval(() => { i = (i + 1) % frames.length; show(); }, intervalMs);
    }
  };
  const stop = () => { clearInterval(timer); timer = null; };
  show();
  start();
  // pause when the tab is hidden or the animation is offscreen — free CPU
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop())).observe(el);
}

// ---- hero: river gauge flood monitor ----
function floodFrames() {
  const W = 38;
  const rows = [
    '          /\\',
    '         /  \\      ____',
    '        /    \\    | .o |',
    '   ____/      \\___|____|__',
    '  (      bank          )',
    '~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
  ];
  const statuses = [
    ['GAUGE 0.2m', 'NORMAL', 0],
    ['GAUGE 0.8m', 'NORMAL', 0],
    ['GAUGE 1.9m', 'WARNING', 1],
    ['GAUGE 3.1m', 'DANGER', 2],
    ['GAUGE 4.4m', 'EVACUATE', 3],
    ['GAUGE 4.4m', 'EVACUATE', 3],
  ];
  return statuses.map(([g, status, h], idx) => {
    const head = ` RIVER GAUGE ${g.padEnd(9)} STATUS: ${status.padEnd(8)}`;
    const bar = ' ' + '|'.repeat(2 + h).padEnd(10, '.') + '|' + '~'.repeat(0);
    const waterRows = Array.from({ length: h }, () => ' ' + '~'.repeat(W));
    const landRows = rows.slice(0, rows.length - h);
    const waterline = ' ' + '~'.repeat(W);
    const pad = (s) => s.padEnd(W).slice(0, W);
    return [
      head,
      idx % 2 === 0 && status === 'EVACUATE' ? ' [!][!][!] EVACUATE ZONE [!][!][!]' : ' ' + '·'.repeat(W - 2),
      bar,
      '',
      ...waterRows.map((r) => r),
      ...landRows.map(pad),
      waterline,
    ].join('\n');
  });
}

// ---- method: satellite -> tiles -> mask -> verified task ----
function pipelineFrames() {
  const tiles =
    '+----+----+----+----+\n' +
    '|::::|    |::::|    |\n' +
    '+----+----+----+----+\n' +
    '|    |::::|    |::::|\n' +
    '+----+----+----+----+';
  const mask =
    '  . . # # . . . .\n' +
    '  . # # # # # . .\n' +
    '  . . # # # . . .\n' +
    '  . . . # . . . .\n' +
    '  water: 23.4% of tile';
  const qa =
    '  Q: water extent?      -> 23.4%\n' +
    '  Q: water present?     -> yes\n' +
    '  Q: grew since Monday? -> increase\n' +
    '  grading: arithmetic. no LLM judge.';
  const sat =
    '     .   *  .    *\n' +
    '  *    ____   .\n' +
    '   .--(    )--.     *\n' +
    '  |    \\__/    |  .\n' +
    '  * .  SAR SWATH  *  .';
  return [
    `[1/4 SATELLITE SWATH]\n\n${sat}\n\n  image source: seeded geometry`,
    `[2/4 TILED SCENE]\n\n${tiles}\n\n  256px tiles, land + water classes`,
    `[3/4 WATER MASK]\n\n${mask}\n\n  known BY CONSTRUCTION`,
    `[4/4 VERIFIED TASKS]\n\n${qa}\n\n  cross-check: IoU >= 0.995`,
  ];
}

// ============================================================
// providers
const PROVIDERS = {
  openai: { label: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  anthropic: { label: 'Anthropic', defaultModel: 'claude-3-5-sonnet-latest' },
  gemini: { label: 'Gemini', defaultModel: 'gemini-2.0-flash' },
  'workers-ai': { label: 'Workers AI (free baseline)', defaultModel: '@cf/mistralai/mistral-small-3.1-24b-instruct' },
};

const dataUrlCache = new Map();
async function fetchDataURL(url) {
  if (dataUrlCache.has(url)) return dataUrlCache.get(url);
  const res = await fetch(url);
  const blob = await res.blob();
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  dataUrlCache.set(url, data);
  return data;
}

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = src;
  });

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

function questionFor(task, provider) {
  if (task.type !== 'change' || provider !== 'workers-ai') return task.question;
  return (
    'The LEFT half and the RIGHT half of this image show the same area on two dates (a white divider separates them). ' +
    'Did the water extent INCREASE, DECREASE, or stay roughly the SAME from left to right? Answer with exactly one word: increase, decrease, or same.'
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withRetry(fn, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      const retryable = /429|rate|timeout|502|503|529|network/i.test(msg);
      if (!retryable || i === tries - 1) throw err;
      await sleep(1500 * (i + 1)); // linear backoff
    }
  }
  throw lastErr;
}

async function askProvider(provider, apiKey, model, task) {
  const question = questionFor(task, provider);
  const images = task.images.map(fetchDataURL);

  if (provider === 'openai') {
    const content = [{ type: 'text', text: question }];
    for (const d of await Promise.all(images)) content.push({ type: 'image_url', image_url: { url: d, detail: 'low' } });
    return withRetry(async () => {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 20 }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error?.message || `OpenAI ${res.status}`);
      return j.choices[0].message.content;
    });
  }

  if (provider === 'anthropic') {
    const content = [];
    for (const d of await Promise.all(images)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: d.split(',')[1] } });
    }
    content.push({ type: 'text', text: question });
    return withRetry(async () => {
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
    });
  }

  if (provider === 'gemini') {
    const parts = [{ text: question }];
    for (const d of await Promise.all(images)) {
      parts.push({ inline_data: { mime_type: 'image/png', data: d.split(',')[1] } });
    }
    return withRetry(async () => {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contents: [{ parts }], generationConfig: { maxOutputTokens: 20 } }) }
      );
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error?.message || `Gemini ${res.status}`);
      return j.candidates[0].content.parts[0].text;
    });
  }

  if (provider === 'workers-ai') {
    const image = task.images.length === 2
      ? await compositeTwo(await fetchDataURL(task.images[0]), await fetchDataURL(task.images[1]))
      : await fetchDataURL(task.images[0]);
    return withRetry(async () => {
      const res = await fetch('/api/baseline', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, image }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || `Workers AI ${res.status}`);
      return j.text;
    });
  }

  throw new Error(`unknown provider ${provider}`);
}

// ============================================================
// eval runner — concurrency 3, abortable, live progress
// ============================================================
let running = false;
let abortRun = null;

async function runEval(e) {
  e.preventDefault();
  if (running) return;
  const provider = $('#provider').value;
  const apiKey = $('#apikey').value.trim();
  const modelInput = ($('#model').value.trim() || PROVIDERS[provider].defaultModel).slice(0, 80);
  if (provider !== 'workers-ai' && !apiKey) {
    showRunError('This provider needs an API key. It is used only from your browser — or pick Workers AI for the free baseline.');
    return;
  }
  hideRunError();
  running = true;
  abortRun = new AbortController();
  $('#run-btn').disabled = true;
  $('#run-btn').textContent = 'Running…';
  $('#run-progress').hidden = false;
  $('#results').hidden = true;

  const allTasks = tasksForSet(state.set);
  const tasks = provider === 'workers-ai' ? allTasks.slice(0, 12) : allTasks;
  const t0 = performance.now();
  const detail = new Array(tasks.length);
  let done = 0;

  const worker = async (queue) => {
    while (queue.length && !abortRun.signal.aborted) {
      const idx = queue.shift();
      const task = tasks[idx];
      let response = '', ok = false, error = null;
      try {
        response = await askProvider(provider, apiKey, modelInput, task);
        ok = grade(task, response);
      } catch (err) {
        error = String(err?.message || err);
      }
      detail[idx] = { id: task.id, type: task.type, expected: task.answer, response, ok, error };
      done++;
      const pct = Math.round((done / tasks.length) * 100);
      $('#progress-fill').style.width = pct + '%';
      $('#progress-text').textContent = `${done}/${tasks.length} tasks · model: ${modelInput}`;
    }
  };
  const queue = tasks.map((_, i) => i);
  await Promise.all([worker(queue), worker(queue), worker(queue)]); // concurrency 3

  const duration = Math.round(performance.now() - t0);
  const s = summarize(detail.filter(Boolean));
  $('#results').hidden = false;
  $('#results-title').textContent = `${PROVIDERS[provider].label} · ${modelInput} — ${(s.accuracy * 100).toFixed(1)}% overall`;
  $('#results-table').innerHTML = resultRows(s.byType, s.total, s.correct);
  const failures = detail.filter((r) => r && r.error);
  $('#results-note').textContent = failures.length
    ? `${failures.length} task(s) errored — first: ${failures[0].error}`
    : `Graded in ${(duration / 1000).toFixed(1)}s against mask-derived references. Arithmetic, not opinion.`;

  // send per-task responses so the server can spot-verify extent answers with VeriMask
  const responses = detail.filter(Boolean).map((d) => ({ id: d.id, response: d.response }));
  try {
    const orgKey = document.getElementById('orgkey')?.value.trim();
    await fetch('/api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(orgKey ? { authorization: 'Bearer ' + orgKey } : {}) },
      body: JSON.stringify({ provider: PROVIDERS[provider].label, model: modelInput, total: s.total, correct: s.correct, by_type: s.byType, duration_ms: duration, responses }),
    });
    loadLeaderboard();
  } catch { /* leaderboard storage is best-effort */ }

  running = false;
  abortRun = null;
  $('#run-btn').disabled = false;
  $('#run-btn').textContent = 'Run selected tasks';
}

const pct = (c, t) => (t ? (100 * c / t).toFixed(1) + '%' : '—');

function resultRows(byType, total, correct) {
  const row = (label, c, t) =>
    `<tr><td>${label}</td><td class="${c / t >= 0.7 ? 'score-good' : c / t < 0.4 ? 'score-low' : ''}">${pct(c, t)}</td><td>${c}/${t}</td></tr>`;
  let html = `<tr><th scope="col">Capability</th><th scope="col">Accuracy</th><th scope="col">Correct</th></tr>`;
  html += `<tr><td><strong>Overall</strong></td><td>${pct(correct, total)}</td><td>${correct}/${total}</td></tr>`;
  for (const t of ['detection', 'extent', 'change']) {
    const v = byType[t];
    if (v) html += row(t, v.correct, v.total);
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

// ============================================================
// benchmark browser — keyboard-accessible mask toggle
// ============================================================
function renderBenchmark() {
  const grid = $('#bench-grid');
  const tasks = tasksForSet(state.set).filter((t) => state.filter === 'all' || t.type === state.filter);
  grid.innerHTML = tasks
    .map(
      (t) => `
    <div class="bench-card">
      <div class="chip-row">
        <span class="task-chip">${t.type}</span>
        ${t.meta?.source === 'sentinel-2' ? `<span class="task-chip chip-real" title="Real Sentinel-2 pixels — reference mask from ESA's scene classification, cross-checked against MNDWI (Green−SWIR)">REAL · SENTINEL-2</span>` : ''}
        ${t.meta?.source === 'isic-2018' ? `<span class="task-chip chip-real" title="Real dermoscopy from the ISIC 2018 challenge archive (CC BY-NC 4.0) — expert-curated labels and masks">REAL · ISIC 2018</span>` : ''}
      </div>
      <button type="button" class="mask-toggle" data-task="${t.id}" aria-pressed="false"
        aria-label="Task ${t.id} (${t.type}): toggle ground-truth mask overlay">
        <img src="${t.images[0]}" alt="${t.meta?.source === 'sentinel-2' ? 'Real Sentinel-2 satellite scene' : 'Synthetic satellite scene'} for ${t.type} task ${t.id}" loading="lazy">
      </button>
      <p class="q">${t.question}</p>
      <p class="a caption">REFERENCE: <strong>${t.answer}</strong>${t.tolerance ? ` ±${t.tolerance}` : ''}</p>
      ${t.meta?.source === 'sentinel-2'
        ? `<p class="a caption src-note">ESA SCL water reference${t.meta.mask_iou != null ? ` · MNDWI cross-check IoU ${t.meta.mask_iou}` : ''} · ${t.meta.date ?? ''}</p>`
        : `<button type="button" class="btn btn-secondary btn-sm verify-btn" data-task="${t.id}">Verify with VeriMask</button>
      <p class="a caption verify-out" data-out="${t.id}" hidden></p>`}
    </div>`
    )
    .join('');

  grid.querySelectorAll('.mask-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.task);
      const img = btn.querySelector('img');
      const showingMask = img.getAttribute('src').endsWith('mask.png');
      img.setAttribute('src', showingMask ? task.images[0] : task.images[0].replace('.png', '.mask.png'));
      btn.setAttribute('aria-pressed', String(!showingMask));
    });
  });

  grid.querySelectorAll('.verify-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.task);
      const out = grid.querySelector(`[data-out="${task.id}"]`);
      btn.disabled = true;
      btn.textContent = 'Verifying…';
      try {
        const dataUrl = await fetchDataURL(task.images[0]);
        const res = await fetch('/api/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ image: dataUrl }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j?.error || `verify ${res.status}`);
        const vmPct = (j.water_fraction * 100).toFixed(1);
        out.textContent = `VERIMASK: ${vmPct}% water (thr ${j.threshold}, ${j.duration_ms}ms CPU) · REFERENCE: ${task.type === 'extent' ? task.answer + '%' : task.answer}`;
        out.hidden = false;
      } catch (err) {
        out.textContent = `verify failed: ${String(err?.message || err)}`;
        out.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Verify with VeriMask';
      }
    });
  });
}

document.querySelectorAll('.bench-filter').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bench-filter').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-pressed', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-pressed', 'true');
    state.filter = btn.dataset.filter;
    renderBenchmark();
  });
});

// ---------- live flood watch (NOAA/NWS, no key, edge-cached) ----------
async function loadFloodWatch() {
  const head = $('#flood-headline');
  const detail = $('#flood-detail');
  const list = $('#flood-list');
  try {
    const res = await fetch('/api/floods');
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error || `floods ${res.status}`);
    head.textContent =
      j.active_warnings > 0
        ? `${j.active_warnings} active flood warning${j.active_warnings === 1 ? '' : 's'} right now.`
        : 'No active flood warnings right now.';
    const states = (j.top_states || []).map((s) => `${s.state} (${s.warnings})`).join(' · ');
    detail.textContent = `Sourced live from NOAA/NWS at ${new Date(j.updated).toISOString().slice(11, 16)} UTC · ${j.areas_affected} counties/areas affected${states ? ' · worst-hit: ' + states : ''}. This is the ground truth imagInativ benchmarks models against.`;
    list.innerHTML = (j.top_states || [])
      .map((s) => `<span class="flood-chip">${escapeHtml(s.state)} — ${s.warnings}</span>`)
      .join('');
  } catch (err) {
    head.textContent = 'Live flood watch unavailable.';
    detail.textContent = String(err?.message || err);
  }
}

// ============================================================
// leaderboard
// ============================================================
async function loadLeaderboard() {
  const body = $('#leaderboard-body');
  try {
    const res = await fetch('/api/runs?limit=50');
    const { runs } = await res.json();
    if (!runs.length) {
      body.innerHTML = '<tr><td colspan="7" class="body-sm">No runs yet — be the first: run your model above.</td></tr>';
      return;
    }
    const sorted = [...runs].sort((a, b) => b.correct / b.total - a.correct / a.total);
    body.innerHTML = sorted
      .map((r) => {
        const bt = typeof r.by_type === 'string' ? JSON.parse(r.by_type) : r.by_type || {};
        const overall = (100 * r.correct) / r.total;
        const verified = r.verified_total > 0
          ? ` <span class="verify-badge ${r.verified_correct === r.verified_total ? 'ok' : 'bad'}" title="Spot-checked server-side against VeriMask">${r.verified_correct === r.verified_total ? '✓ VeriMask-verified' : '✗ failed spot-check'}</span>`
          : '';
        return `<tr>
          <td><strong>${escapeHtml(r.model)}</strong>${verified}</td>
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

// ============================================================
// task-set selection (flood / derma / all)
// ============================================================
function tasksForSet(set) {
  if (set === 'derma') return state.tasks.filter((t) => t.meta?.source === 'isic-2018');
  if (set === 'flood') return state.tasks.filter((t) => t.meta?.source !== 'isic-2018');
  return state.tasks;
}

// ============================================================
// org workspaces (multi-tenancy) + Turnstile
// ============================================================
async function initOrgPanel() {
  const form = $('#org-form');
  if (!form) return;

  // Turnstile: render only when the server has a site key configured
  try {
    const cfg = await (await fetch('/api/config')).json();
    if (cfg.turnstile_site_key) {
      state.turnstileSiteKey = cfg.turnstile_site_key;
      $('#turnstile-row').hidden = false;
      await new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.onload = resolve;
        s.onerror = resolve;
        document.head.appendChild(s);
      });
      if (window.turnstile?.render) {
        window.turnstile.render('#turnstile-widget', {
          sitekey: cfg.turnstile_site_key,
          callback: (token) => { state.turnstileToken = token; },
          'expired-callback': () => { state.turnstileToken = null; },
        });
      }
    }
  } catch { /* config is optional */ }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#org-error');
    err.hidden = true;
    const name = $('#org-name').value.trim();
    const email = $('#org-email').value.trim();
    if (name.length < 2 || !email) {
      err.textContent = 'Organization name and a valid owner email are required.';
      err.hidden = false;
      return;
    }
    if (state.turnstileSiteKey && !state.turnstileToken) {
      err.textContent = 'Complete the human verification first.';
      err.hidden = false;
      return;
    }
    const btn = $('#org-btn');
    btn.disabled = true;
    btn.textContent = 'Creating…';
    try {
      const res = await fetch('/api/orgs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, turnstile_token: state.turnstileToken }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
      $('#org-api-key').textContent = out.api_key;
      $('#org-admin-code').textContent = out.admin_code;
      $('#org-result').hidden = false;
      form.querySelectorAll('input, button[type=submit]').forEach((el) => (el.disabled = el.type === 'submit'));
    } catch (e2) {
      err.textContent = String(e2?.message || e2);
      err.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create workspace';
    }
  });

  form.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const el = document.getElementById(btn.dataset.copy);
      if (el?.textContent) {
        try { await navigator.clipboard.writeText(el.textContent); btn.textContent = 'Copied'; } catch { /* clipboard denied */ }
      }
    });
  });
}

// ============================================================
// init
// ============================================================
(async function init() {
  playAscii($('#ascii-hero'), floodFrames(), 900);
  playAscii($('#ascii-method'), pipelineFrames(), 1700);
  const res = await fetch('/tasks.json');
  const data = await res.json();
  state.tasks = data.tasks;
  renderBenchmark();
  loadLeaderboard();
  loadFloodWatch();
  $('#run-form').addEventListener('submit', runEval);
  $('#taskset').addEventListener('change', (e) => { state.set = e.target.value; renderBenchmark(); });
  initOrgPanel();
})();
