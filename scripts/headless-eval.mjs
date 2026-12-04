// Headless multi-provider eval — runs the certified 232-task slice against
// any provider and posts the run to the leaderboard.
//
//   PROVIDER=gemini node scripts/headless-eval.mjs [limit]
//
// Keys come from env (GEMINI_API_KEY / MISTRAL_API_KEY / NVIDIA_API_KEY /
// GROQ_API_KEY / OPENAI_API_KEY) or a /tmp/saccade-keys.txt-style file
// (never committed). Task images: clinical from disk, synthetic rendered
// headlessly from the generator.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade, summarize } from '../public/grader.mjs';
import { certifiedSlice, paramsFor, metricsFor, maskRaster, W, H } from '../public/synthetic.mjs';
import { encodePNG } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(join(ROOT, '.env'));
const PROVIDER = process.env.PROVIDER ?? 'gemini';
const LIMIT = parseInt(process.argv[2] ?? '0', 10); // 0 = all 232
const POST_URL = process.env.POST_URL ?? 'https://saccade.festiya.workers.dev/api/runs';

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]]) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const PROVIDERS = {
  gemini: {
    label: 'Gemini',
    env: 'GEMINI_API_KEY',
    model: process.env.EVAL_MODEL ?? 'gemini-2.5-flash',
    ask: askGemini,
  },
  openrouter: {
    label: 'OpenRouter',
    env: 'OPENROUTER_API_KEY',
    model: process.env.EVAL_MODEL ?? 'google/gemini-2.5-flash',
    ask: askOpenAICompat('https://openrouter.ai/api/v1'),
  },
  mistral: {
    label: 'Mistral',
    env: 'MISTRAL_API_KEY',
    model: process.env.EVAL_MODEL ?? 'pixtral-12b-2409',
    ask: askOpenAICompat('https://api.mistral.ai/v1'),
  },
  nvidia: {
    label: 'Custom (OpenAI-compatible)',
    env: 'NVIDIA_API_KEY',
    model: process.env.EVAL_MODEL ?? 'meta/llama-3.2-90b-vision-instruct',
    ask: askOpenAICompat('https://integrate.api.nvidia.com/v1'),
  },
  groq: {
    label: 'Custom (OpenAI-compatible)',
    env: 'GROQ_API_KEY',
    model: process.env.EVAL_MODEL ?? 'meta-llama/llama-4-scout-17b-16e-instruct',
    ask: askOpenAICompat('https://api.groq.com/openai/v1'),
  },
  openai: {
    label: 'OpenAI',
    env: 'OPENAI_API_KEY',
    model: process.env.EVAL_MODEL ?? 'gpt-4o-mini',
    ask: askOpenAICompat('https://api.openai.com/v1'),
  },
};

const conf = PROVIDERS[PROVIDER];
const KEY = process.env[conf.env] ?? keyFromFile(conf.env);
if (!KEY) { console.error(`missing ${conf.env}`); process.exit(1); }

function keyFromFile(env) {
  const f = '/tmp/saccade-keys.txt';
  if (!existsSync(f)) return null;
  const short = env.replace('_API_KEY', '');
  const lines = readFileSync(f, 'utf8').split('\n');
  const line = lines.find((l) => l.toUpperCase().startsWith(env)) ||
               lines.find((l) => l.toUpperCase().startsWith(short));
  if (!line) return null;
  return line.split(/[:=]/).slice(1).join(':').trim();
}

// ---------- synthetic image rendering (headless, exact) ----------
function renderRGB(p) {
  const { mask } = maskRaster(p);
  const rgb = new Uint8Array(W * H * 3);
  const base = [214, 172, 148].map((c) => Math.min(255, Math.round(c * p.tone)));
  const rnd = mulberry32(Math.round(p.cx * 1000) ^ Math.round(p.cy * 977));
  const pig = [0.85, 1.15, 0.55];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let r = base[0], g = base[1], b = base[2];
      if (mask[i]) {
        const dx = x + 0.5 - p.cx, dy = y + 0.5 - p.cy;
        const ring = Math.min(0.999, Math.hypot(dx, dy) / p.base);
        let f;
        if (p.shades === 1) f = 0.55 + 0.6 * (1 - ring);
        else {
          const band = p.shades === 2 ? (ring < 0.5 ? 1 : 0) : (ring < 0.34 ? 0 : ring < 0.72 ? 1 : 2);
          f = pig[band] * (1.1 - 0.25 * ring);
        }
        r = Math.min(255, Math.round(78 * f * p.tone));
        g = Math.min(255, Math.round(46 * f * p.tone));
        b = Math.min(255, Math.round(38 * f * p.tone));
      }
      const n = (rnd() - 0.5) * 14;
      rgb[i * 3] = Math.max(0, Math.min(255, Math.round(r + n)));
      rgb[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(g + n * 0.7)));
      rgb[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(b + n * 0.5)));
    }
  }
  return rgb;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- build task list ----------
const dsIdx = process.argv.indexOf('--dataset');
const DATASET_DIR = process.env.DATASET_DIR ?? (dsIdx !== -1 ? process.argv[dsIdx + 1] : null);
const DATASET = process.env.DATASET ?? 'core'; // core | commercial | all
const tasks = [];
if (DATASET_DIR) {
  const VALID_TYPES = new Set(['triage', 'extent', 'asymmetry', 'border', 'color']);
  const csvPath = join(DATASET_DIR, 'labels.csv');
  if (!existsSync(csvPath)) { console.error(`missing ${csvPath}`); process.exit(1); }
  const rows = readFileSync(csvPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < rows.length; i++) {
    const parts = rows[i].split(',').map((s) => s.trim());
    if (parts.length < 3) continue;
    const [fname, rawType, ...rest] = parts;
    if (i === 0 && fname.toLowerCase() === 'filename') continue;
    const type = rawType.toLowerCase();
    const imgPath = join(DATASET_DIR, fname);
    if (!VALID_TYPES.has(type) || !existsSync(imgPath)) continue;
    tasks.push({ id: `byo-${tasks.length + 1}`, type, answer: rest.join(',').trim(), kind: 'clinical', pngBuffer: readFileSync(imgPath) });
  }
} else {
  const clinical = JSON.parse(readFileSync(join(ROOT, 'public', 'tasks.json'), 'utf8')).tasks;
  const synSlice = certifiedSlice(200);
  const commercialPath = join(ROOT, 'public', 'commercial-tasks.json');
  const commercial = (DATASET === 'commercial' || DATASET === 'all') && existsSync(commercialPath)
    ? JSON.parse(readFileSync(commercialPath, 'utf8')).tasks
    : [];
  for (const t of clinical) tasks.push({ ...t, kind: 'clinical' });
  for (const t of synSlice) {
    const p = paramsFor(t.seed);
    metricsFor(p);
    const png = encodePNG(W, H, renderRGB(p));
    tasks.push({ ...t, kind: 'synthetic', pngBuffer: png });
  }
  for (const t of commercial) tasks.push({ ...t, kind: 'clinical' });
}
const RUN_TASKS = LIMIT ? tasks.slice(0, LIMIT) : tasks;
console.log(`provider=${PROVIDER} model=${conf.model} tasks=${RUN_TASKS.length}`);

// ---------- provider adapters ----------
function dataUrl(buf) { return `data:image/png;base64,${buf.toString('base64')}`; }

async function askGemini(task, imgs) {
  const parts = [{ text: task.question }];
  for (const b64 of imgs) parts.push({ inline_data: { mime_type: 'image/png', data: b64 } });
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${conf.model}:generateContent?key=${process.env.GEMINI_API_KEY || keyFromFile('GEMINI')}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contents: [{ parts }], generationConfig: { maxOutputTokens: 20 } }), signal: AbortSignal.timeout(120000) },
  );
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `Gemini ${res.status}`);
  return j.candidates[0].content.parts[0].text;
}

function askOpenAICompat(base) {
  return async (task, imgs) => {
    const content = [{ type: 'text', text: task.question }];
    for (const b64 of imgs) content.push({ type: 'image_url', image_url: { url: dataUrl(Buffer.from(b64, 'base64')) } });
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, 'user-agent': 'Mozilla/5.0 (compatible; saccade-eval/1.0)' },
      body: JSON.stringify({ model: conf.model, messages: [{ role: 'user', content }], max_tokens: 512 }),
      signal: AbortSignal.timeout(120000),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error?.message || j?.message || `${PROVIDER} ${res.status}`);
    return j.choices[0].message.content;
  };
}

// ---------- run loop (concurrency 2, retry on 429/5xx, checkpoint/resume) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function askWithRetry(task, imgs) {
  let lastErr;
  for (let i = 0; i < 5; i++) {
    try { return await conf.ask(task, imgs); }
    catch (err) {
      lastErr = err;
      if (!/429|rate|502|503|529|timeout|high demand/i.test(String(err))) throw err;
      const wait = 15000 * Math.pow(1.5, i);
      console.warn(`  [retry ${i + 1}/5] ${task.id}: ${err.message} — waiting ${Math.round(wait / 1000)}s`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

const ckptDir = join(ROOT, 'eval-results');
mkdirSync(ckptDir, { recursive: true });
const safeModel = conf.model.replace(/[^a-zA-Z0-9._-]+/g, '_');
const ckptFile = join(ckptDir, `${PROVIDER}-${safeModel}-checkpoint.json`);
const ckpt = existsSync(ckptFile) ? JSON.parse(readFileSync(ckptFile, 'utf8')) : {};

const imgsFor = (t) => {
  if (t.kind === 'synthetic') return [t.pngBuffer.toString('base64')];
  return t.images.map((p) => readFileSync(join(ROOT, 'public', p.replace(/^\//, ''))).toString('base64'));
};

const DELAY_MS = parseInt(process.env.EVAL_DELAY_MS ?? '0', 10);
const t0 = Date.now();
const detail = new Array(RUN_TASKS.length);
let next = 0;
async function worker() {
  while (true) {
    const idx = next++;
    if (idx >= RUN_TASKS.length) break;
    if (DELAY_MS > 0) await sleep(DELAY_MS);
    const task = RUN_TASKS[idx];
    if (ckpt[task.id] && !ckpt[task.id].error) {
      detail[idx] = ckpt[task.id];
      process.stdout.write(detail[idx].ok ? '✓' : '·');
      continue;
    }
    let response = '', ok = false, error = null;
    try {
      response = await askWithRetry(task, imgsFor(task));
      ok = grade(task, response);
    } catch (err) {
      error = String(err?.message || err).slice(0, 200);
    }
    detail[idx] = { id: task.id, type: task.type, expected: task.answer, response, ok, error, dx: task.meta?.dx };
    ckpt[task.id] = detail[idx];
    if (idx % 10 === 9) writeFileSync(ckptFile, JSON.stringify(ckpt));
    process.stdout.write(`${ok ? '✓' : error ? '✗' : '·'}${idx % 20 === 19 ? ' ' : ''}`);
    if (idx % 40 === 39) process.stdout.write(` [${idx + 1}/${RUN_TASKS.length} ${Math.round((Date.now() - t0) / 1000)}s]\n`);
  }
}
await Promise.all([worker(), worker()]);
console.log('');

const s = summarize(detail.filter(Boolean));
const duration = Math.round((Date.now() - t0) / 1000) * 1000;
console.log(JSON.stringify({ provider: conf.label, model: conf.model, overall: (s.accuracy * 100).toFixed(1) + '%', byType: s.byType, duration_s: Math.round(duration / 1000) }, null, 1));

// triage report card
const tri = detail.filter((r) => r && r.type === 'triage' && !r.error && r.dx);
if (tri.length) {
  const mal = tri.filter((r) => r.dx === 'melanoma');
  const ben = tri.filter((r) => r.dx !== 'melanoma');
  const saidYes = (r) => String(r.response).toLowerCase().includes('yes');
  console.log('triage:', JSON.stringify({
    sensitivity: Math.round(100 * mal.filter(saidYes).length / mal.length) + '%',
    specificity: Math.round(100 * ben.filter((r) => !saidYes(r)).length / ben.length) + '%',
  }));
}

// persist + post
const outDir = join(ROOT, 'eval-results');
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `${PROVIDER}-${Date.now()}.json`);
writeFileSync(file, JSON.stringify({ provider: conf.label, model: conf.model, summary: s, detail }, null, 1));
console.log('saved', file);
if (!DATASET_DIR) try {
  const res = await fetch(POST_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: conf.label, model: conf.model, total: s.total, correct: s.correct, by_type: s.byType, duration_ms: duration }),
  });
  console.log('leaderboard post:', res.status);
} catch (e) { console.log('leaderboard post failed:', String(e)); }
