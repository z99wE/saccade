// Saccade Score — head-to-head race: run N models on the same frozen tasks and
// print live branded results, one terminal lane per model.
//
//   node scripts/score-race.mjs [taskCount]
//
// Models are fixed (edit RACERS to change): three providers, three companies.
// Keys come from .env (OPENROUTER_API_KEY). Real requests, real grades.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade } from '../public/grader.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = parseInt(process.argv[2] ?? '12', 10);
const key = readFileSync(join(ROOT, '.env'), 'utf8').match(/OPENROUTER_API_KEY=(.+)/)[1].trim();

const RACERS = [
  { lane: 'openai', model: 'openai/gpt-6.2-astra', company: 'OpenAI' },
  { lane: 'anthropic', model: 'anthropic/claude-sonnet-4.5', company: 'Anthropic' },
  { lane: 'alibaba', model: 'qwen/qwen3-vl-30b-a3b-instruct', company: 'Alibaba' },
];

// Balanced exam: even mix of melanomas, benign lesions, and extent tasks so
// every error direction (missed cancer / false alarm / bad measurement) shows.
const ALL = JSON.parse(readFileSync(join(ROOT, 'public/tasks.json'), 'utf8')).tasks;
const perKind = Math.max(1, Math.round(COUNT / 3));
const tasks = [
  ...ALL.filter((t) => t.type === 'triage' && t.answer === 'yes').slice(0, perKind),
  ...ALL.filter((t) => t.type === 'triage' && t.answer === 'no').slice(0, perKind),
  ...ALL.filter((t) => t.type === 'extent').slice(0, perKind),
];
const img64 = (id) => readFileSync(join(ROOT, 'public/tasks', `${id}.png`)).toString('base64');

const question = (t) =>
  t.type === 'extent'
    ? 'Approximately what percentage of the image area does the lesion cover? Answer with a number only.'
    : 'Was this lesion diagnosed as MELANOMA? Answer with exactly one word: yes or no.';

async function ask(model, task) {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      max_tokens: 40,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: `data:image/png;base64,${img64(task.id)}` } },
        { type: 'text', text: `This is a dermoscopic image of a skin lesion. ${question(task)}` },
      ]}],
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.choices[0].message.content.trim();
}

const outDir = join(ROOT, 'race-results');
mkdirSync(outDir, { recursive: true });
const line = (model, s) => `${new Date().toISOString().slice(11, 19)} [${model}] ${s}`;

await Promise.all(RACERS.map(async (r) => {
  const log = [];
  const say = (s) => log.push(s);
  say(`SACCADE SCORE ▸ ${r.model}`);
  say(`  company: ${r.company} · exam: ${tasks.length} clinical tasks · frozen set`);
  let correct = 0, cancers = 0, caught = 0, benign = 0, cleared = 0;
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    let answer = '', ok = false, err = null;
    try { answer = await ask(r.model, t); ok = grade(t, answer); }
    catch (e) { err = String(e.message || e).slice(0, 60); }
    if (t.type === 'triage' && t.answer === 'yes') { cancers++; if (ok) caught++; }
    if (t.type === 'triage' && t.answer === 'no') { benign++; if (ok) cleared++; }
    if (ok) correct++;
    say(err
      ? `  ${t.id} ${t.type.padEnd(7)} ✗ ERROR  ${err}`
      : `  ${t.id} ${t.type.padEnd(7)} answered: ${answer.slice(0, 24).padEnd(24)} ${ok ? '✓' : '✗'}  ${correct}/${i + 1}`);
    writeFileSync(join(outDir, `${r.lane}.log`), log.join('\n'));
  }
  const pct = ((100 * correct) / tasks.length).toFixed(1);
  const sens = cancers ? Math.round((100 * caught) / cancers) : 100;
  const spec = benign ? Math.round((100 * cleared) / benign) : 100;
  say('  ────────────────────────────────────────');
  say(`  FINAL ▸ ${correct}/${tasks.length} correct · ${pct}% · sensitivity ${sens}% · specificity ${spec}%`);
  say(`  saccade score ▸ ${pct}`);
  writeFileSync(join(outDir, `${r.lane}.log`), log.join('\n'));
  writeFileSync(join(outDir, `${r.lane}.done`), JSON.stringify({ model: r.model, company: r.company, correct, total: tasks.length, pct, sens, spec }));
  console.log(line(r.lane, `done ${correct}/${tasks.length} (${pct}%)`));
}));
console.log('RACE COMPLETE');
