import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('worker allows OpenRouter provider', () => {
  const src = readFileSync(join(ROOT, 'src/worker/index.ts'), 'utf8');
  assert.match(src, /'OpenRouter'/);
});

test('public/index.html has no inline executable script tags (CSP script-src self)', () => {
  const html = readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  // Non-executable data blocks (e.g. type="application/ld+json") never run,
  // so CSP script-src does not apply to them; everything else must have src=.
  const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*\btype="application\/ld\+json")[^>]*>/gi)];
  assert.equal(inlineScripts.length, 0);
});
