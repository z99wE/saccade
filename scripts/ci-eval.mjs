// CI eval runner — runs the frozen benchmark in CI (no browser).
// Needs OPENAI_API_KEY env var. Writes results.json for ci-gate.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade, summarize } from '../public/grader.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY = process.env.OPENAI_API_KEY;
if (!KEY) {
  console.error('OPENAI_API_KEY not set');
  process.exit(1);
}
const MODEL = process.env.EVAL_MODEL ?? 'gpt-4o-mini';

const tasks = JSON.parse(readFileSync(join(ROOT, 'public', 'tasks.json'), 'utf8')).tasks;

async function ask(task) {
  const content = [{ type: 'text', text: task.question }];
  for (const img of task.images) {
    const b64 = readFileSync(join(ROOT, 'public', img.replace(/^\//, ''))).toString('base64');
    content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${b64}`, detail: 'low' } });
  }
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content }], max_tokens: 20 }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `OpenAI ${res.status}`);
  return j.choices[0].message.content;
}

const detail = [];
for (const task of tasks) {
  let response = '', ok = false, error = null;
  try {
    response = await ask(task);
    ok = grade(task, response);
  } catch (err) {
    error = String(err?.message || err);
  }
  detail.push({ id: task.id, type: task.type, expected: task.answer, response, ok, error });
  process.stdout.write(`${task.id} ${ok ? '✓' : error ? '✗' : '·'} `);
}
console.log('');

const s = summarize(detail);
writeFileSync(
  join(ROOT, 'results.json'),
  JSON.stringify({ model: MODEL, ...s, detail, finished_at: new Date().toISOString() }, null, 2)
);
console.log(`model ${MODEL}: ${(s.accuracy * 100).toFixed(1)}% (${s.correct}/${s.total}) -> results.json`);
