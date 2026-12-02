// Produce public/BENCHMARK_MANIFEST.json — version + SHA-256 checksums of
// everything an external auditor needs to replay a benchmark run.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (f) => createHash('sha256').update(readFileSync(join(ROOT, f))).digest('hex');

const manifest = {
  benchmark_version: '1.0.0',
  generated_at: new Date().toISOString(),
  certified_slice: { synthetic: 200, clinical: 32, total: 232 },
  grading: { method: 'exact-word + tolerance arithmetic', tolerance: { synthetic_extent: 5, clinical_extent: 10 } },
  tasks_sha256: sha('public/tasks.json'),
  grader_sha256: sha('public/grader.mjs'),
  generator_sha256: sha('public/synthetic.mjs'),
  synthetic_regen_command: 'node scripts/render-synthetic-dataset.mjs',
  notes: 'Certified synthetic slice: first 200 unambiguous tasks, family = seed % 5, seeds ascending from 1. Re-derivable from public/synthetic.mjs alone.',
};

writeFileSync(join(ROOT, 'public', 'BENCHMARK_MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('manifest written:', manifest.benchmark_version, manifest.tasks_sha256.slice(0, 12) + '…');
