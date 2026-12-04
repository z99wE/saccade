import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const appJs = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');

test('UI has all primary route sections', () => {
  for (const page of ['home', 'how', 'run', 'benchmark', 'leaderboard']) {
    assert.ok(html.includes(`data-page="${page}"`), `missing data-page="${page}"`);
  }
});

test('UI has task-count selector and BYO dataset dropzone', () => {
  assert.ok(html.includes('id="tasklimit"'), 'missing #tasklimit');
  assert.ok(html.includes('id="byo-row"'), 'missing #byo-row');
  assert.ok(html.includes('id="byo-drop"'), 'missing #byo-drop');
  assert.ok(html.includes('id="byo-sample-csv"'), 'missing #byo-sample-csv');
});

test('app.js enforces BYO privacy and type allowlist', () => {
  assert.ok(appJs.includes("state.set !== 'byo'"), 'BYO runs must not post to public leaderboard');
  assert.ok(appJs.includes('VALID_TYPES'), 'BYO CSV parser must validate task types');
});
