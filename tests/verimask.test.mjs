// VeriMask engine tests — decode + Otsu + fraction. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyPng, otsuThreshold } from '../src/engine/verimask.mjs';
import { encodePNG } from '../scripts/lib/png.mjs';

// synthetic scene: 25% dark (water) in the top-left quadrant, bright elsewhere
function makeScene(w, h, darkFrac) {
  const rgb = new Uint8Array(w * h * 3);
  const darkUntil = Math.floor(w * h * darkFrac);
  for (let i = 0; i < w * h; i++) {
    const v = i < darkUntil ? 40 : 180;
    rgb[i * 3] = v; rgb[i * 3 + 1] = v; rgb[i * 3 + 2] = v;
  }
  return encodePNG(w, h, rgb);
}

test('otsu: separates bimodal histogram between the classes', () => {
  const gray = new Uint8Array(2000);
  for (let i = 0; i < 1000; i++) gray[i] = 40;
  for (let i = 1000; i < 2000; i++) gray[i] = 180;
  const t = otsuThreshold(gray);
  assert.ok(t >= 40 && t < 180, `threshold ${t} not between classes`);
});

test('verimask: recovers exact water fraction of a clean scene', async () => {
  const png = makeScene(64, 64, 0.25);
  const r = await verifyPng(png);
  assert.equal(r.width, 64);
  assert.equal(r.height, 64);
  assert.equal(r.water_fraction, 0.25);
});

test('verimask: near-extreme fractions stay extreme (0.1% / 99.9%)', async () => {
  const dry = await verifyPng(makeScene(32, 32, 0.001));
  const wet = await verifyPng(makeScene(32, 32, 0.999));
  assert.ok(dry.water_fraction < 0.01, `dry fraction ${dry.water_fraction}`);
  assert.ok(wet.water_fraction > 0.99, `wet fraction ${wet.water_fraction}`);
});

test('verimask: unimodal scene is reported, not invented', async () => {
  // constant mid-gray: no separable water/land classes
  const rgb = new Uint8Array(32 * 32 * 3).fill(128);
  const r = await verifyPng(encodePNG(32, 32, rgb));
  assert.equal(r.unimodal, true);
  assert.equal(r.water_fraction, 0);
});

test('verimask: real generated task decodes and lands near its reference', async () => {
  const { readFileSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const root = join(dirname(new URL(import.meta.url).pathname), '..');
  const tasks = JSON.parse(readFileSync(join(root, 'public', 'tasks.json'), 'utf8'));
  const task = tasks.tasks.find((t) => t.type === 'extent');
  const png = readFileSync(join(root, 'public', task.images[0].replace(/^\//, '')));
  const r = await verifyPng(png);
  assert.ok(Math.abs(r.water_fraction * 100 - task.answer) <= 2,
    `verimask ${(r.water_fraction * 100).toFixed(1)}% vs reference ${task.answer}%`);
});

test('verimask: rejects non-PNG input', async () => {
  await assert.rejects(() => verifyPng(new Uint8Array([1, 2, 3])), /not a PNG/);
});
