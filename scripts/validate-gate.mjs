// Validation gate: verifies that a `nop` baseline scores 0.0 and an
// `oracle` reference solution scores 1.0 across all clinical + synthetic tasks.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade, summarize } from '../public/grader.mjs';
import { certifiedSlice } from '../public/synthetic.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const clinical = JSON.parse(readFileSync(join(ROOT, 'public/tasks.json'), 'utf8')).tasks;
const commercialPath = join(ROOT, 'public/commercial-tasks.json');
const commercial = existsSync(commercialPath)
  ? JSON.parse(readFileSync(commercialPath, 'utf8')).tasks
  : [];
const synthetic = certifiedSlice();
const allTasks = [...clinical, ...synthetic, ...commercial];

// 1. nop agent: empty response must score 0.0
const nopResults = allTasks.map((t) => ({
  type: t.type,
  ok: grade(t, ''),
}));
const nopSummary = summarize(nopResults);

// 2. oracle agent: ground-truth answer must score 1.0
const oracleResults = allTasks.map((t) => ({
  type: t.type,
  ok: grade(t, String(t.answer)),
}));
const oracleSummary = summarize(oracleResults);

console.log(`Validation Gate (${allTasks.length} tasks: ${clinical.length} clinical + ${synthetic.length} synthetic + ${commercial.length} commercial)`);
console.log(`  nop    accuracy: ${(nopSummary.accuracy * 100).toFixed(0)}% (${nopSummary.correct}/${nopSummary.total})`);
console.log(`  oracle accuracy: ${(oracleSummary.accuracy * 100).toFixed(0)}% (${oracleSummary.correct}/${oracleSummary.total})`);

if (nopSummary.accuracy !== 0) {
  console.error('FAIL: nop baseline did not score 0%');
  process.exit(1);
}
if (oracleSummary.accuracy !== 1) {
  console.error('FAIL: oracle baseline did not score 100%');
  process.exit(1);
}

console.log('PASS: nop=0%, oracle=100%');
