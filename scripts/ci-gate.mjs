// CI gate — fails the build when overall accuracy drops below MIN_ACCURACY.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIN = parseFloat(process.env.MIN_ACCURACY ?? '0.6');
const results = JSON.parse(readFileSync(join(ROOT, 'results.json'), 'utf8'));

if (results.accuracy < MIN) {
  console.error(`GATE FAILED: ${(results.accuracy * 100).toFixed(1)}% < ${(MIN * 100).toFixed(0)}% for ${results.model}`);
  process.exit(1);
}
console.log(`GATE PASSED: ${(results.accuracy * 100).toFixed(1)}% >= ${(MIN * 100).toFixed(0)}% for ${results.model}`);
