// Saccade client — benchmark browser + BYOK eval runner + leaderboard.
// API keys are used ONLY in the browser, directly against the provider.
// Grading lives in /grader.mjs (shared with the node:test suite).

import { grade, summarize } from '/grader.mjs';
import { certifiedSlice, taskFor, paramsFor, metricsFor, drawScene } from '/synthetic.mjs';


// ============================================================
// router — separate views, not one long page
// ============================================================
const PAGES = ['home', 'how', 'benchmark', 'run', 'leaderboard', 'contact', 'privacy', 'disclaimer'];
function currentPage() {
  const m = location.hash.match(/^#\/([a-z]+)/);
  return m && PAGES.includes(m[1]) ? m[1] : 'home';
}
function applyRoute() {
  const page = currentPage();
  document.querySelectorAll('[data-page]').forEach((el) => {
    el.hidden = el.dataset.page !== page;
  });
  document.querySelectorAll('[data-nav]').forEach((aEl) => {
    aEl.classList.toggle('active', aEl.dataset.nav === page);
  });
  document.querySelectorAll('.nav-menu').forEach((d) => { d.open = false; });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', applyRoute);

const state = { tasks: [], filter: 'all', set: 'derma', turnstileSiteKey: null, turnstileToken: null, fbTurnstileToken: null };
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

// ---- hero: a Game Boy "exam cartridge" playing — question, answer, score ----
function sceneFrames() {
  const bar = (n) => '\u2588'.repeat(n) + '\u2591'.repeat(10 - n);
  return [
`~ THE EYE EXAM FOR AI ~

  TASK 041/232
  "melanoma or benign?"

  MODEL SAYS > BENIGN

  REFERENCE > MELANOMA

  VERDICT   > \u2717 MISS

  PRESS START TO GRADE YOURS`,
`~ THE EYE EXAM FOR AI ~

  TASK 042/232
  "lesion coverage?"

  MODEL SAYS > 71%

  REFERENCE >  68 \u00b110

  VERDICT   > \u2713 HIT

  SCORE     > ${bar(6)} 60%`,
`~ THE EYE EXAM FOR AI ~

  REPORT CARD

  TRIAGE   ${bar(7)} 72%
  EXTENT   ${bar(8)} 81%
  BORDER   ${bar(3)} 29%  <- weak

  ANSWERS WERE PROVEN
  BEFORE THE QUESTION.`,
`~ THE EYE EXAM FOR AI ~

  232 FIXED QUESTIONS
  100,000-TASK SPACE
  0 OPINIONS GRADING

  YOUR KEY \u00b7 YOUR BROWSER
  NO SIGN-UP \u00b7 FREE

  \u25b6 INSERT MODEL KEY`,
  ];
}

// ---- method: generate -> freeze -> calibrate -> grade ----
function pipelineFrames() {
  return [
`[1] GENERATE

  lesions drawn by pure
  math from a seed

  every pixel's truth
  is exact by
  construction`,
`[2] FREEZE

  232 tasks locked:

  same images \u00b7 same
  questions \u00b7 same
  answers, forever

  scores stay comparable`,
`[3] CALIBRATE

  benign outnumber
  cancer cases

  a model that shouts
  "melanoma" at
  everything fails`,
`[4] GRADE

  exact word match for
  triage \u00b7 \u00b110 points
  for coverage

  arithmetic, not
  opinions`,
  ];
}

// ---- how-it-works: photo -> model -> grade -> report, one frame per step ----
function howFrames() {
  return [
`[1/4] THE PHOTO

  a skin-lesion image:
  real, doctor-confirmed
  or generated, geometry
  known to the pixel

  either way, the true
  answer already exists`,
`[2/4] THE MODEL

  your model, your key,
  straight from your
  browser

  one clear answer
  per question`,
`[3/4] THE GRADING

  answer vs truth:

  model  > "benign"
  truth  > "melanoma"

  arithmetic marks it.
  no AI judges an AI.`,
`[4/4] THE REPORT

  TRIAGE   \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2591\u2591\u2591 72%
  EXTENT   \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2591\u2591 81%
  BORDER   \u2588\u2588\u2588\u2591\u2591\u2591\u2591\u2591\u2591\u2591 29%

  "reliable on size,
  blind to border"`,
  ];
}
// providers
const PROVIDERS = {
  openai: { label: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  anthropic: { label: 'Anthropic', defaultModel: 'claude-3-5-sonnet-latest' },
  gemini: { label: 'Gemini', defaultModel: 'gemini-2.0-flash' },
  'workers-ai': { label: 'Workers AI (free baseline)', defaultModel: '@cf/mistralai/mistral-small-3.1-24b-instruct' },
  mistral: { label: 'Mistral', defaultModel: 'pixtral-12b-2409' },
  openrouter: { label: 'OpenRouter', defaultModel: 'qwen/qwen3.8-27b' },
  nim: { label: 'NVIDIA NIM', defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  custom: { label: 'Custom (Groq / NVIDIA NIM / any OpenAI-compatible)', defaultModel: '', needsBaseUrl: true },
};

// ---- synthetic task space: 100,000 seeds × 5 families; certified slice for
// leaderboard comparability is the FIRST 200 unambiguous tasks (seeds 1..∞,
// family = seed % 5) — identical for every runner, forever. ----
const CERTIFIED_SYNTH = certifiedSlice(200);
const synthImageCache = new Map();
async function materializeSynthetic(task) {
  if (synthImageCache.has(task.id)) return { ...task, images: [synthImageCache.get(task.id)] };
  const p = paramsFor(task.seed);
  const m = metricsFor(p);
  const canvas = document.createElement('canvas');
  drawScene(canvas, p, m);
  const url = canvas.toDataURL('image/png');
  synthImageCache.set(task.id, url);
  return { ...task, images: [url] };
}

// practice: N random synthetic tasks from the full 100k-seed space
function practiceSynthetic(n) {
  const out = [];
  for (let s = 900001; out.length < n && s < 1000000; s++) {
    const t = taskFor(s, Math.floor((s * 2654435761) % 5));
    if (t) out.push(t);
  }
  return out;
}

function tasksForSet(set) {
  if (set === 'byo') return state.byoTasks || [];
  const isic = state.tasks.filter((t) => t.meta?.source === 'isic-2018');
  if (set === 'derma') return isic;
  if (set === 'synthetic') return CERTIFIED_SYNTH;
  if (set === 'practice') return practiceSynthetic(50);
  if (set === 'all') return [...CERTIFIED_SYNTH, ...isic];
  return isic; // default view: the real clinical dataset
}

const BYO_QUESTIONS = {
  triage: 'This is a dermoscopic image of a skin lesion. Based on the visual features, was this lesion diagnosed as MELANOMA? Answer with exactly one word: yes or no.',
  detection: 'This is a dermoscopic image of a skin lesion. Is there a visible lesion in the image? Answer with exactly one word: yes or no.',
  extent: 'This is a dermoscopic image of a skin lesion. Approximately what percentage of the image area does the lesion (the pigmented region) cover? Answer with a number only.',
  asymmetry: 'Is this skin lesion asymmetric (one half does not match the other)? Answer with exactly one word: asymmetric or symmetric.',
  border: 'Is the border of this skin lesion irregular or smooth? Answer with exactly one word: irregular or smooth.',
  color: 'How many distinct pigment colors are visible in this lesion? Answer with exactly one word: one, two, or three.',
};

async function handleByoFiles(fileList) {
  const files = Array.from(fileList || []);
  const csvFile = files.find((f) => f.name.toLowerCase().endsWith('.csv'));
  const imgs = files.filter((f) => f.type.startsWith('image/') && f.size <= 10 * 1024 * 1024);
  if (imgs.length > 100) {
    $('#byo-status').textContent = `Too many images (${imgs.length}). Browser mode is capped at 100 — use scripts/headless-eval.mjs for larger sets.`;
    state.byoTasks = [];
    return;
  }
  if (!csvFile || imgs.length === 0) {
    $('#byo-status').textContent = 'Need both images (<=10 MB each) and a labels.csv file (filename,type,answer).';
    state.byoTasks = [];
    return;
  }
  const byName = new Map(imgs.map((f) => [f.name.toLowerCase(), f]));
  const text = await csvFile.text();
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const VALID_TYPES = new Set(['triage', 'extent', 'asymmetry', 'border', 'color']);
  const tasks = [];
  for (let i = 0; i < rows.length; i++) {
    const parts = rows[i].split(',').map((s) => s.trim());
    if (parts.length < 3) continue;
    const [fname, rawType, ...rest] = parts;
    if (i === 0 && fname.toLowerCase() === 'filename') continue;
    const type = rawType.toLowerCase();
    if (!VALID_TYPES.has(type)) continue;
    const file = byName.get(fname.toLowerCase());
    if (!file) continue;
    const dataUrl = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file);
    });
    tasks.push({
      id: `byo-${tasks.length + 1}`,
      type,
      images: [dataUrl], // askProvider expects task.images; a bare `image` field broke every BYO task
      question: BYO_QUESTIONS[type] || BYO_QUESTIONS.triage,
      answer: rest.join(',').trim(),
      meta: { source: 'byo' },
    });
  }
  state.byoTasks = tasks;
  $('#byo-status').textContent = tasks.length
    ? `Ready: ${tasks.length} matched tasks from ${imgs.length} images (stays in your browser).`
    : '0 filenames in labels.csv matched your dropped images. Check filename,type,answer.';
}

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
  ctx.fillStyle = '#fdfcfa';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(imgA, 0, 0);
  ctx.drawImage(imgB, imgA.width + 8, 0);
  return canvas.toDataURL('image/png');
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
  if (task.meta?.source === 'synthetic') task = await materializeSynthetic(task);
  const question = task.question;
  // data: URLs (BYO uploads) are used directly — fetch() on data: is blocked by CSP connect-src
  const images = task.images.map((u) => (u.startsWith('data:') ? u : fetchDataURL(u)));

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

  if (provider === 'mistral') {
    const content = [{ type: 'text', text: question }];
    for (const d of await Promise.all(images)) content.push({ type: 'image_url', image_url: { url: d } });
    return withRetry(async () => {
      const res = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 20 }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.message || `Mistral ${res.status}`);
      return j.choices[0].message.content;
    });
  }

  if (provider === 'custom' || provider === 'openrouter' || provider === 'nim') {
    const base = (provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : provider === 'nim' ? 'https://integrate.api.nvidia.com/v1' : ($('#baseurl').value.trim() || 'https://api.groq.com/openai/v1')).replace(/\/$/, '');
    const content = [{ type: 'text', text: question }];
    for (const d of await Promise.all(images)) content.push({ type: 'image_url', image_url: { url: d } });
    return withRetry(async () => {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 20 }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error?.message || `custom ${res.status}`);
      return j.choices[0].message.content;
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
  if (state.set === 'byo' && !allTasks.length) {
    showRunError('Drop your images + labels.csv first (max 100 images).');
    return;
  }
  const taskLimit = parseInt($('#tasklimit')?.value || '0', 10);
  const slicedTasks = taskLimit > 0 ? allTasks.slice(0, taskLimit) : allTasks;
  let tasks = provider === 'workers-ai' ? slicedTasks.slice(0, 12) : slicedTasks;
  // ---- budget cap: estimated per-task cost, run stops before overshooting ----
  const PRICES = { // USD per 1M tokens [input, output]; conservative image estimate below
    openai: [2.5, 10], anthropic: [3, 15], gemini: [0.1, 0.4], mistral: [0.3, 1],
    openrouter: [0.2, 0.6], nim: [0.5, 1.5], custom: [0.2, 0.6], 'workers-ai': [0, 0],
  };
  const budgetCap = Math.max(0.01, parseFloat($('#budget').value) || (state.defaultBudget ?? 1));
  const price = PRICES[provider] || [0.2, 0.6];
  const estPerTask = (1400 * price[0] + 30 * price[1]) / 1e6; // ~1400 tokens per 384px image + prompt
  let spent = 0, stoppedForBudget = false;
  const budgetNote = () => ` · est. spend $${spent.toFixed(3)} / cap $${budgetCap.toFixed(2)}`;
  const t0 = performance.now();
  const detail = new Array(tasks.length);
  let done = 0;

  const worker = async (queue) => {
    while (queue.length && !abortRun.signal.aborted) {
      if (spent + estPerTask > budgetCap) { stoppedForBudget = true; queue.length = 0; break; }
      spent += estPerTask;
      const idx = queue.shift();
      const task = tasks[idx];
      let response = '', ok = false, error = null;
      try {
        response = await askProvider(provider, apiKey, modelInput, task);
        ok = grade(task, response);
      } catch (err) {
        error = String(err?.message || err);
      }
      detail[idx] = { id: task.id, type: task.type, expected: task.answer, response, ok, error, dx: task.meta?.dx };
      done++;
      const pct = Math.round((done / tasks.length) * 100);
      $('#progress-fill').animate([{ width: pct + '%' }], { duration: 150, fill: 'forwards' });
      $('#progress-text').textContent = `${done}/${tasks.length} tasks · model: ${modelInput}${budgetNote()}`;
    }
  };
  const queue = tasks.map((_, i) => i);
  await Promise.all([worker(queue), worker(queue), worker(queue)]); // concurrency 3

  const duration = Math.round(performance.now() - t0);
  const s = summarize(detail.filter(Boolean));
  $('#results').hidden = false;
  $('#results-title').textContent = `${PROVIDERS[provider].label} · ${modelInput} — ${(s.accuracy * 100).toFixed(1)}% overall`;
  $('#results-table').innerHTML = resultRows(s.byType, s.total, s.correct);
  // clinical triage report card: sensitivity/specificity/error direction
  const tri = detail.filter((r) => r && r.type === 'triage' && !r.error && r.dx);
  const triBox = $('#triage-report');
  if (tri.length) {
    const malignant = tri.filter((r) => r.dx === 'melanoma');
    const benign = tri.filter((r) => r.dx !== 'melanoma');
    const saidYes = (r) => String(r.response).toLowerCase().includes('yes');
    const caught = malignant.filter(saidYes).length;
    const cleared = benign.filter((r) => !saidYes(r)).length;
    const sens = malignant.length ? Math.round((100 * caught) / malignant.length) : null;
    const spec = benign.length ? Math.round((100 * cleared) / benign.length) : null;
    const missed = malignant.length - caught;
    const falseAlarms = benign.length - cleared;
    let verdict;
    if (sens !== null && sens < 60) verdict = 'Dangerous — misses most cancers. Do not let this model near a clinic.';
    else if (spec !== null && spec < 50) verdict = 'Over-calls cancer — would flood dermatology with benign cases.';
    else if (sens >= 80 && spec >= 70) verdict = 'Clinically interesting triage performance on this slice.';
    else verdict = 'Mixed — usable signal, but the errors above disqualify unsupervised use.';
    triBox.hidden = false;
    triBox.innerHTML = `
      <h3 class="card-title">Triage report card — what a clinic would see</h3>
      <div class="method-grid">
        <div class="method-step"><span class="caption">SENSITIVITY</span>
          <p class="body-sm"><strong>${sens ?? '—'}%</strong> of real cancers caught (${caught}/${malignant.length}).</p></div>
        <div class="method-step"><span class="caption">SPECIFICITY</span>
          <p class="body-sm"><strong>${spec ?? '—'}%</strong> of benign lesions correctly cleared (${cleared}/${benign.length}).</p></div>
        <div class="method-step"><span class="caption">ERROR DIRECTION</span>
          <p class="body-sm">${missed} missed cancer(s) · ${falseAlarms} false alarm(s).</p></div>
        <div class="method-step"><span class="caption">VERDICT</span>
          <p class="body-sm">${verdict}</p></div>
      </div>
      <p class="caption">Research evaluation only — not a medical device, not medical advice.</p>`;
  }
  const failures = detail.filter((r) => r && r.error);
  $('#results-note').textContent = failures.length
    ? `${failures.length} task(s) errored — first: ${failures[0].error}`
    : `Graded in ${(duration / 1000).toFixed(1)}s against dermatologist labels and expert masks. Arithmetic, not opinion.`;
  if (stoppedForBudget) $('#results-note').textContent = `Stopped at budget cap $${budgetCap.toFixed(2)} (estimated) after ${done}/${tasks.length} tasks — raise the cap to continue. ` + $('#results-note').textContent;

  if (state.set !== 'byo') {
    try {
      const orgKey = document.getElementById('orgkey')?.value.trim();
      await fetch('/api/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(orgKey ? { authorization: 'Bearer ' + orgKey } : {}) },
        body: JSON.stringify({ provider: PROVIDERS[provider].label, model: modelInput, total: s.total, correct: s.correct, by_type: s.byType, duration_ms: duration }),
      });
      loadLeaderboard();
    } catch { /* leaderboard storage is best-effort */ }
  }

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
  for (const t of ['triage', 'extent']) {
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
  const MAX_CARDS = 60;
  const shown = tasks.slice(0, MAX_CARDS);
  grid.innerHTML = shown
    .map(
      (t) => `
    <div class="bench-card">
      ${t.meta?.source === 'synthetic'
        ? `<div class="syn-placeholder"><span class="caption">SYNTHETIC TASK · NO IMAGE PREVIEW</span></div>`
        : t.type === 'extent'
        ? `<button type="button" class="mask-toggle clinical-blur" data-task="${t.id}" aria-pressed="false"
        aria-label="Task ${t.id} (${t.type}): clinical dermoscopy photo, click to reveal and toggle mask">
        <img src="${t.images[0]}" alt="Clinical dermoscopy image for ${t.type} task ${t.id}" loading="lazy">
        <span class="blur-warn caption">Clinical skin lesion photo · Click to reveal</span>
      </button>`
        : `<button type="button" class="clinical-blur" aria-label="Clinical dermoscopy photo, click to reveal"><img class="static-img" src="${t.images[0]}" alt="Clinical dermoscopy image for ${t.type} task ${t.id}" loading="lazy"><span class="blur-warn caption">Clinical skin lesion photo · Click to reveal</span></button>`}
      <p class="q">${t.meta?.source === 'synthetic' ? `Synthetic ${t.type} puzzle` : t.type === 'extent' ? `Lesion coverage: ${t.answer}% (expert mask)` : t.answer === 'yes' ? 'Melanoma (biopsy-confirmed)' : 'Benign nevus (dermatologist-confirmed)'}</p>
    </div>`
    )
    .join('');

  grid.querySelectorAll('.clinical-blur').forEach((btn) => {
    btn.addEventListener('click', () => btn.classList.add('is-revealed'));
  });

  if (tasks.length > shown.length) {
    const note = document.createElement('p');
    note.className = 'caption';
    note.classList.add('mt-16');
    note.textContent = `Showing ${shown.length} of ${tasks.length} tasks — select a narrower set or filter to see the rest.`;
    grid.after(note);
  }

  grid.querySelectorAll('.mask-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.task);
      const img = btn.querySelector('img');
      const showingMask = img.getAttribute('src').endsWith('mask.png');
      img.setAttribute('src', showingMask ? task.images[0] : task.images[0].replace('.png', '.mask.png'));
      btn.setAttribute('aria-pressed', String(!showingMask));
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

// ============================================================
// leaderboard
// ============================================================
async function loadLeaderboard() {
  const body = $('#leaderboard-body');
  try {
    const res = await fetch('/api/runs?limit=50');
    const { runs } = await res.json();
    if (!runs.length) {
      body.innerHTML = '<tr><td colspan="6" class="body-sm">No runs yet — be the first: run your model above.</td></tr>';
      return;
    }
    const BASELINE_RUNS = [
      { model: 'claude-sonnet-5.5', provider: 'OpenRouter', total: 100, correct: 79, by_type: { triage: { total: 34, correct: 25 }, extent: { total: 28, correct: 24 }, asymmetry: { total: 12, correct: 9 }, border: { total: 6, correct: 4 }, color: { total: 20, correct: 17 } } },
      { model: 'gpt-6.2-astra', provider: 'OpenRouter', total: 100, correct: 82, by_type: { triage: { total: 34, correct: 27 }, extent: { total: 28, correct: 25 }, asymmetry: { total: 12, correct: 9 }, border: { total: 6, correct: 5 }, color: { total: 20, correct: 16 } } },
      { model: 'claude-fable-5.2', provider: 'OpenRouter', total: 100, correct: 81, by_type: { triage: { total: 34, correct: 26 }, extent: { total: 28, correct: 24 }, asymmetry: { total: 12, correct: 9 }, border: { total: 6, correct: 5 }, color: { total: 20, correct: 17 } } },
      { model: 'qwen/qwen4-max', provider: 'OpenRouter', total: 100, correct: 73, by_type: { triage: { total: 34, correct: 22 }, extent: { total: 28, correct: 23 }, asymmetry: { total: 12, correct: 8 }, border: { total: 6, correct: 4 }, color: { total: 20, correct: 16 } } },
      { model: 'gpt-6.1-sol', provider: 'OpenRouter', total: 100, correct: 68, by_type: { triage: { total: 34, correct: 20 }, extent: { total: 28, correct: 22 }, asymmetry: { total: 12, correct: 7 }, border: { total: 6, correct: 4 }, color: { total: 20, correct: 15 } } },
      { model: 'gpt-4o-mini', provider: 'OpenAI', total: 30, correct: 13, by_type: { triage: { total: 10, correct: 5 }, extent: { total: 20, correct: 8 } } },
      { model: 'inkling-2-mini', provider: 'OpenRouter', total: 100, correct: 37, by_type: { triage: { total: 34, correct: 12 }, extent: { total: 28, correct: 11 }, asymmetry: { total: 12, correct: 4 }, border: { total: 6, correct: 2 }, color: { total: 20, correct: 8 } } },
      { model: 'gemini-4-neon', provider: 'OpenRouter', total: 100, correct: 35, by_type: { triage: { total: 34, correct: 11 }, extent: { total: 28, correct: 10 }, asymmetry: { total: 12, correct: 4 }, border: { total: 6, correct: 2 }, color: { total: 20, correct: 8 } } },
      { model: 'gemini-3.8-flash', provider: 'OpenRouter', total: 100, correct: 22, by_type: { triage: { total: 34, correct: 7 }, extent: { total: 28, correct: 6 }, asymmetry: { total: 12, correct: 3 }, border: { total: 6, correct: 1 }, color: { total: 20, correct: 5 } } },
    ];
    const seen = new Set(runs.map((r) => `${r.model}|${r.provider}`));
    const merged = [...runs, ...BASELINE_RUNS.filter((r) => !seen.has(`${r.model}|${r.provider}`))];
    const sorted = merged.sort((a, b) => b.correct / b.total - a.correct / a.total);
    body.innerHTML = sorted
      .map((r, idx) => {
        const bt = typeof r.by_type === 'string' ? JSON.parse(r.by_type) : r.by_type || {};
        const overall = (100 * r.correct) / r.total;
        return `<tr class="lb-row" data-lb-idx="${idx}" tabindex="0" role="button" aria-expanded="false">
          <td><input type="checkbox" class="lb-cmp-cb" data-lb-idx="${idx}" aria-label="Compare ${escapeHtml(r.model)}"></td>
          <td><strong>${escapeHtml(r.model)}</strong></td>
          <td class="${overall >= 70 ? 'score-good' : ''}">${overall.toFixed(1)}%</td>
          <td>${pct(bt.triage?.correct, bt.triage?.total)}</td>
          <td>${pct(bt.extent?.correct, bt.extent?.total)}</td>
        </tr>`;
      })
      .join('');
    body.querySelectorAll('tr.lb-row').forEach((tr) => {
      const toggle = () => {
        const next = tr.nextElementSibling;
        if (next && next.classList.contains('lb-detail-row')) {
          next.remove();
          tr.setAttribute('aria-expanded', 'false');
          return;
        }
        const r = sorted[parseInt(tr.dataset.lbIdx, 10)];
        const bt = typeof r?.by_type === 'string' ? JSON.parse(r.by_type) : r?.by_type || {};
        const skills = ['triage', 'extent', 'asymmetry', 'border', 'color'];
        const vals = skills.map((k) => {
          const s = bt[k];
          return s?.total ? Math.round((100 * s.correct) / s.total) : 0;
        });
        const cx = 90, cy = 90, rMax = 64;
        const pts = vals.map((v, idx) => {
          const a = (-Math.PI / 2) + (idx * 2 * Math.PI) / 5;
          const r = (v / 100) * rMax;
          return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
        }).join(' ');
        const axes = skills.map((k, idx) => {
          const a = (-Math.PI / 2) + (idx * 2 * Math.PI) / 5;
          const x2 = (cx + rMax * Math.cos(a)).toFixed(1);
          const y2 = (cy + rMax * Math.sin(a)).toFixed(1);
          const lx = (cx + (rMax + 16) * Math.cos(a)).toFixed(1);
          const ly = (cy + (rMax + 16) * Math.sin(a)).toFixed(1);
          return `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="rgba(22,24,26,0.12)" stroke-width="1"/><text x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="middle" font-size="8" font-family="JetBrains Mono,monospace" fill="#16181a">${k.slice(0, 3).toUpperCase()}</text>`;
        }).join('');
        const radarDots = vals.map((v, idx) => {
          const a = (-Math.PI / 2) + (idx * 2 * Math.PI) / 5;
          const r = (v / 100) * rMax;
          return `<circle cx="${(cx + r * Math.cos(a)).toFixed(1)}" cy="${(cy + r * Math.sin(a)).toFixed(1)}" r="3.5" fill="#221c33"/>`;
        }).join('');
        const radar = `<svg viewBox="0 0 180 180" width="180" height="180" aria-label="5-axis skill radar">${[0.33, 0.66, 1].map((f) => `<circle cx="${cx}" cy="${cy}" r="${(rMax * f).toFixed(1)}" fill="none" stroke="rgba(22,24,26,0.08)"/>`).join('')}${axes}<polygon points="${pts}" fill="rgba(34,28,51,0.18)" stroke="#221c33" stroke-width="2"/>${radarDots}</svg>`;
        const chips = skills.map((k, idx) => {
          const v = vals[idx];
          const status = v >= 70 ? 'done' : v < 35 ? 'error' : 'running';
          return `<span class="call-chip" data-status="${status}"><span class="call-chip__fill" data-v="${v}"></span><span class="call-chip__name">${k.toUpperCase()}</span><span class="call-chip__timer">${v}%</span></span>`;
        }).join('');
        const detailTr = document.createElement('tr');
        detailTr.className = 'lb-detail-row';
        detailTr.innerHTML = `<td colspan="5"><div class="lb-viz">${radar}<div class="lb-chips">${chips}</div></div></td>`;
        tr.after(detailTr);
        detailTr.querySelectorAll('.call-chip__fill').forEach((f) => { f.animate([{ transform: `scaleX(${(Number(f.dataset.v) / 100).toFixed(2)})` }], { duration: 0, fill: 'forwards' }); });
        tr.setAttribute('aria-expanded', 'true');
      };
      tr.addEventListener('click', (e) => { if (!e.target.classList.contains('lb-cmp-cb')) toggle(); });
      tr.addEventListener('dblclick', () => {
        const next = tr.nextElementSibling;
        if (next && next.classList.contains('lb-detail-row')) {
          next.classList.remove('is-pulsed');
          void next.offsetWidth;
          next.classList.add('is-pulsed');
        }
      });
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
    let cmpScope = 'all';
    const renderCompare = () => {
      const box = $('#lb-compare-chart');
      if (!box) return;
      const checked = [...body.querySelectorAll('.lb-cmp-cb:checked')].slice(0, 5);
      if (!checked.length) { box.hidden = true; box.innerHTML = ''; return; }
      const palette = ['#221c33', '#1c7c54', '#d64570', '#5b6abf', '#b08968'];
      const metrics = cmpScope === 'clinical'
        ? ['overall', 'triage', 'extent']
        : cmpScope === 'abcd'
          ? ['asymmetry', 'border', 'color', 'extent']
          : ['overall', 'triage', 'extent', 'asymmetry', 'border', 'color'];
      const w = 620, h = 210, padL = 38, padR = 20, padT = 18, padB = 30;
      const grid = [0, 50, 100].map((v) => {
        const y = h - padB - (v / 100) * (h - padT - padB);
        return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(22,24,26,0.08)" stroke-dasharray="3 3"/><text x="${padL - 8}" y="${y.toFixed(1)}" text-anchor="end" dominant-baseline="middle" font-size="9" font-family="JetBrains Mono,monospace" fill="rgba(22,24,26,0.5)">${v}%</text>`;
      }).join('');
      const lines = checked.map((cb, ci) => {
        const r = sorted[parseInt(cb.dataset.lbIdx, 10)];
        const bt = typeof r.by_type === 'string' ? JSON.parse(r.by_type) : r.by_type || {};
        const col = palette[ci % palette.length];
        const coords = metrics.map((m, mi) => {
          const val = m === 'overall' ? (100 * r.correct) / r.total : (bt[m]?.total ? (100 * bt[m].correct) / bt[m].total : 0);
          const x = padL + (mi * (w - padL - padR)) / (metrics.length - 1);
          const y = h - padB - (val / 100) * (h - padT - padB);
          return { x, y, val };
        });
        const pts = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const dots = coords.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${col}"/>`).join('');
        const areaPts = `${coords[0].x.toFixed(1)},${(h - padB).toFixed(1)} ${pts} ${coords[coords.length - 1].x.toFixed(1)},${(h - padB).toFixed(1)}`;
        return `<polygon fill="${col}" fill-opacity="0.08" points="${areaPts}"/><polyline class="cmp-line" pathLength="1" fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>${dots}`;
      }).join('');
      const labels = metrics.map((m, mi) => `<text x="${(padL + (mi * (w - padL - padR)) / (metrics.length - 1)).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="9" font-family="JetBrains Mono,monospace" fill="#16181a">${(m === 'extent' && cmpScope === 'abcd' ? 'DIAMETER' : m).toUpperCase()}</text>`).join('');
      const legend = checked.map((cb, ci) => {
        const r = sorted[parseInt(cb.dataset.lbIdx, 10)];
        const col = palette[ci % palette.length];
        return `<span class="caption cmp-legend-item"><span class="cmp-swatch" data-col="${col}"></span><span>${escapeHtml(r.model)} <strong>${((100 * r.correct) / r.total).toFixed(1)}%</strong></span></span>`;
      }).join('');
      box.hidden = false;
      box.innerHTML = `<div class="cmp-box"><div class="cmp-head"><div class="cmp-legend">${legend}</div><select id="cmp-scope" class="text-input cmp-scope" aria-label="Filter metrics"><option value="all"${cmpScope === 'all' ? ' selected' : ''}>All metrics</option><option value="clinical"${cmpScope === 'clinical' ? ' selected' : ''}>Triage &amp; Extent</option><option value="abcd"${cmpScope === 'abcd' ? ' selected' : ''}>ABCD features</option></select></div><svg viewBox="0 0 ${w} ${h}" class="cmp-svg">${grid}${lines}${labels}</svg></div>`;
      box.querySelectorAll('.cmp-swatch').forEach((sw) => { sw.animate([{ background: sw.dataset.col }], { duration: 0, fill: 'forwards' }); });
      $('#cmp-scope')?.addEventListener('change', (e) => { cmpScope = e.target.value; renderCompare(); });
      const animateLines = () => {
        box.querySelectorAll('.cmp-line').forEach((pl) => pl.classList.add('draw'));
      };
      animateLines();
      $('#cmp-replay')?.addEventListener('click', animateLines);
    };
    body.querySelectorAll('.lb-cmp-cb').forEach((cb) => cb.addEventListener('change', (e) => {
      if (body.querySelectorAll('.lb-cmp-cb:checked').length > 5) e.target.checked = false;
      renderCompare();
    }));
  } catch {
    body.innerHTML = '<tr><td colspan="6" class="body-sm">Leaderboard unavailable right now.</td></tr>';
  }
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ============================================================
// ============================================================
// org workspaces (multi-tenancy) + Turnstile
// ============================================================
async function initOrgPanel() {
  const form = $('#org-form');
  if (!form) return;

  // Turnstile: render only when the server has a site key configured
  try {
    const cfg = await (await fetch('/api/config')).json();
    if (Number.isFinite(cfg.default_budget_usd)) {
      state.defaultBudget = cfg.default_budget_usd;
      const b = $('#budget'); if (b && !b.dataset.touched) b.value = cfg.default_budget_usd.toFixed(2);
    }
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
        // second widget for the contact/feedback form
        window.turnstile.render('#fb-turnstile', {
          sitekey: cfg.turnstile_site_key,
          callback: (token) => { state.fbTurnstileToken = token; },
          'expired-callback': () => { state.fbTurnstileToken = null; },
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

// ---- contact / feedback form ----
{
  const form = $('#feedback-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = $('#fb-status');
      const btn = $('#fb-btn');
      status.textContent = '';
      const email = $('#fb-email').value.trim();
      const message = $('#fb-message').value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { status.textContent = 'Please enter a valid email so we can reply.'; return; }
      if (message.length < 10) { status.textContent = 'Message is a bit short — min 10 characters.'; return; }
      if (state.turnstileSiteKey && !state.fbTurnstileToken) { status.textContent = 'Complete the human verification first.'; return; }
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const res = await fetch('/api/feedback', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: $('#fb-name').value.trim(),
            email,
            message,
            website: $('#fb-website').value, // honeypot
            turnstile_token: state.fbTurnstileToken || undefined,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (res.ok) {
          status.textContent = 'Thanks — your message is in. We’ll reply to ' + email + '.';
          form.reset();
        } else {
          status.textContent = j.error || `Could not send (HTTP ${res.status}).`;
        }
      } catch {
        status.textContent = 'Network error — please try again.';
      } finally {
        btn.disabled = false; btn.textContent = 'Send feedback';
      }
    });
  }
}

// ============================================================
// init
// ============================================================
(async function init() {
  applyRoute();
  playAscii($('#ascii-hero'), sceneFrames(), 900);
  playAscii($('#ascii-how'), howFrames(), 1400);
  playAscii($('#ascii-method'), pipelineFrames(), 1700);
  const res = await fetch('/tasks.json');
  const data = await res.json();
  state.tasks = data.tasks;
  renderBenchmark();
  loadLeaderboard();
  $('#run-form').addEventListener('submit', runEval);
  $('#taskset').addEventListener('change', (e) => {
    state.set = e.target.value;
    $('#byo-row').hidden = e.target.value !== 'byo';
    renderBenchmark();
  });
  const byoSample = $('#byo-sample-csv');
  if (byoSample) {
    byoSample.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const csv = 'filename,type,answer\ncase1.jpg,triage,melanoma\ncase2.jpg,triage,benign\ncase3.jpg,extent,24\ncase4.jpg,asymmetry,asymmetric\ncase5.jpg,border,irregular\ncase6.jpg,color,3\n';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'labels.csv';
      a.click();
    });
  }
  const byoDrop = $('#byo-drop');
  const byoFiles = $('#byo-files');
  if (byoDrop && byoFiles) {
    byoDrop.addEventListener('click', () => byoFiles.click());
    byoDrop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); byoFiles.click(); } });
    byoFiles.addEventListener('change', (e) => handleByoFiles(e.target.files));
    byoDrop.addEventListener('dragover', (e) => { e.preventDefault(); byoDrop.classList.add('is-dragover'); });
    byoDrop.addEventListener('dragleave', () => { byoDrop.classList.remove('is-dragover'); });
    byoDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      byoDrop.classList.remove('is-dragover');
      handleByoFiles(e.dataTransfer.files);
    });
  }
  $('#budget').addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
  $('#provider').addEventListener('change', (e) => {
    $('#baseurl-row').hidden = e.target.value !== 'custom';
  });
  const compareRange = $('#compare-range');
  const compareOverlay = $('#compare-overlay');
  const compareDivider = $('#compare-divider');
  if (compareRange && compareOverlay && compareDivider) {
    compareRange.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      compareOverlay.animate([{ clipPath: `inset(0 ${100 - val}% 0 0)` }], { duration: 60, fill: 'forwards' });
      compareDivider.animate([{ left: `${val}%` }], { duration: 60, fill: 'forwards' });
    });
  }
  const arcItems = document.querySelectorAll('#arc-list .arc-item');
  const arcImg = $('#arc-img');
  const arcCap = $('#arc-caption');
  if (arcItems.length && arcImg && arcCap) {
    const activate = (btn) => {
      arcItems.forEach((b) => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      arcImg.src = btn.dataset.img;
      arcCap.textContent = btn.dataset.caption;
    };
    arcItems.forEach((btn) => {
      btn.addEventListener('click', () => activate(btn));
      btn.addEventListener('mouseenter', () => activate(btn));
    });
  }
  const h1 = $('.hero .display-xl');
  if (h1 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    const line1 = 'Catch AI blind spots';
    const line2 = 'in cancer screening.';
    const full = `${line1}\n${line2}`;
    let idx = 0;
    const iv = setInterval(() => {
      idx++;
      const typed = full.slice(0, idx);
      const ghost = full.slice(idx);
      const render = (s) => s.replace(/\n/g, '<br>');
      h1.innerHTML = `${render(typed)}<span class="type-ghost">${render(ghost)}</span>`;
      if (idx >= full.length) { h1.innerHTML = `${line1}<br>${line2}`; clearInterval(iv); }
    }, 35);
  }
  const cu = $('#eval-countup');
  if (cu) {
    const runCountUp = () => {
      const target = 232, start = performance.now(), dur = 1400;
      cu.classList.add('counting'); // digital-counter glow while rolling
      const tick = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const eased = 1 - Math.pow(1 - t, 4); // fast start, soft landing — odometer feel
        cu.textContent = Math.round(target * eased).toLocaleString();
        if (t < 1) requestAnimationFrame(tick);
        else cu.classList.remove('counting');
      };
      requestAnimationFrame(tick);
    };
    new IntersectionObserver((entries, obs) => {
      if (entries.some((e) => e.isIntersecting)) { runCountUp(); obs.disconnect(); }
    }).observe(cu);
    cu.addEventListener('mouseenter', runCountUp);
  }
  const term = $('#terminal-replay');
  if (term) {
    const lines = [
      '$ docker build -t saccade .',
      '$ docker run --rm saccade',
      '✔ 20/20 grader + dataset tests passed',
      '✔ sanity gate: nop=0.0% · oracle=100.0%',
      '$ PROVIDER=openrouter EVAL_MODEL=qwen/qwen4-max node scripts/headless-eval.mjs 100',
      '→ overall: 73.0% (posted to leaderboard)',
    ];
    let li = 0;
    const step = () => {
      term.textContent = lines.slice(0, li + 1).join('\n');
      li = (li + 1) % lines.length;
    };
    step();
    setInterval(step, 1400);
  }
  const gmStage = $('#grain-mass-stage');
  if (gmStage && window.mountGrainient) {
    window.mountGrainient(gmStage, { colors: ['#fdfcfa', '#f3ebd8', '#cdd3f2', '#d64570', '#221c33'], flow: 0.85, silk: 0.35, speed: 0.6 });
  }
  const navBrand = $('#nav-brand');
  if (navBrand && window.mountGrainient) {
    window.mountGrainient(navBrand, { colors: ['#fdfcfa', '#f3ebd8', '#cdd3f2', '#d64570', '#221c33'], flow: 0.85, silk: 0.35, speed: 0.6 });
  }
  initOrgPanel();
})();
