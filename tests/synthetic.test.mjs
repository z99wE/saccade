// synthetic generator tests — determinism, exclusion zones, certified slice
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paramsFor, metricsFor, taskFor, certifiedSlice } from '../public/synthetic.mjs';

test('same seed → identical metrics (determinism)', () => {
  for (const seed of [1, 42, 9999]) {
    const a = metricsFor(paramsFor(seed));
    const b = metricsFor(paramsFor(seed));
    assert.deepEqual(a, b);
  }
});

test('different seeds → different metrics (variation)', () => {
  const seen = new Set();
  for (let s = 1; s <= 50; s++) seen.add(JSON.stringify(metricsFor(paramsFor(s))));
  assert.ok(seen.size > 40, `only ${seen.size} distinct metric sets over 50 seeds`);
});

test('metrics are sane: area in (0,100], asym in [0,1]', () => {
  for (let s = 1; s <= 200; s++) {
    const m = metricsFor(paramsFor(s));
    assert.ok(m.areaPct > 0 && m.areaPct <= 100, `seed ${s} area ${m.areaPct}`);
    assert.ok(m.asymIndex >= 0 && m.asymIndex <= 1);
    assert.ok(m.shades >= 1 && m.shades <= 3);
  }
});

test('tasks never sit in ambiguous parameter regions', () => {
  for (let s = 1; s <= 2000; s++) {
    for (let f = 0; f < 5; f++) {
      const t = taskFor(s, f);
      if (!t) continue;
      const p = paramsFor(s), m = metricsFor(p);
      if (t.type === 'asymmetry') {
        assert.ok(m.asymIndex <= 0.08 || m.asymIndex > 0.28, `seed ${s} asym in exclusion zone`);
        assert.equal(t.answer, m.asymIndex > 0.28 ? 'asymmetric' : 'symmetric');
      }
      if (t.type === 'border') {
        assert.ok(p.irregular <= 0.06 || p.irregular > 0.20, `seed ${s} border in exclusion zone`);
      }
      if (t.type === 'triage') {
        const score = (p.irregular > 0.13 ? 1 : 0) + (m.asymIndex > 0.18 ? 1 : 0) + (p.shades >= 2 ? 1 : 0);
        assert.notEqual(score, 2, `seed ${s} triage ambiguous`);
      }
      if (t.type === 'extent') {
        assert.ok(t.answer >= 2.5 && t.answer <= 45);
      }
    }
  }
});

test('certified slice: exactly 200 tasks, all valid, deterministic', () => {
  const a = certifiedSlice(200);
  const b = certifiedSlice(200);
  assert.equal(a.length, 200);
  assert.deepEqual(a.map((t) => t.id), b.map((t) => t.id));
  assert.ok(a.every((t) => t.answer !== undefined && t.question));
});
