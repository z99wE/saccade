// node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grade, summarize } from '../public/grader.mjs';

// ---------- detection ----------
test('detection: exact word match', () => {
  const t = { type: 'detection', answer: 'yes' };
  assert.equal(grade(t, 'yes'), true);
  assert.equal(grade(t, 'Yes.'), true);
  assert.equal(grade(t, 'The image contains water, so yes'), true);
  assert.equal(grade(t, 'no'), false);
  assert.equal(grade(t, 'unsure'), false);
  assert.equal(grade(t, ''), false);});

test('detection: "no" inside a longer word must not match', () => {
  const t = { type: 'detection', answer: 'no' };
  assert.equal(grade(t, 'nothing suggests water... so yes'), false); // only standalone "yes" -> wrong answer
  assert.equal(grade(t, 'no'), true);
  assert.equal(grade(t, 'nothing here'), false); // "nothing" is not "no"
});

// ---------- change ----------
test('change: increase/decrease/same, word-boundary safe', () => {
  const t = { type: 'change', answer: 'same' };
  assert.equal(grade(t, 'increase'), false);
  assert.equal(grade(t, 'it stayed the same'), true);
  assert.equal(grade(t, 'DECREASE'), false);
  const t2 = { type: 'change', answer: 'decrease' };
  assert.equal(grade(t2, 'the water did decrease'), true);
  assert.equal(grade(t2, 'the water decreased'), false); // inflected forms don't match, strict by design
});

// ---------- extent ----------
test('extent: within tolerance passes, outside fails', () => {
  const t = { type: 'extent', answer: 23.4, tolerance: 8 };
  assert.equal(grade(t, '25'), true);
  assert.equal(grade(t, 'about 30 percent'), true);
  assert.equal(grade(t, '31.5'), false);
  assert.equal(grade(t, '5'), false);
  assert.equal(grade(t, 'I see no water'), false);
});

test('extent: respects task-specific tolerance', () => {
  const t = { type: 'extent', answer: 50, tolerance: 2 };
  assert.equal(grade(t, '51.9'), true);
  assert.equal(grade(t, '53'), false);
});

test('extent: negative or malformed numbers fail safely', () => {
  const t = { type: 'extent', answer: 20, tolerance: 8 };
  assert.equal(grade(t, '-12'), false);
  assert.equal(grade(t, 'NaN'), false);
  assert.equal(grade(t, null), false);
});

// ---------- summarize ----------
test('summarize: per-type rollup', () => {
  const detail = [
    { type: 'detection', ok: true },
    { type: 'detection', ok: false },
    { type: 'extent', ok: true },
    { type: 'extent', ok: true },
    { type: 'change', ok: false },
  ];
  const s = summarize(detail);
  assert.equal(s.total, 5);
  assert.equal(s.correct, 3);
  assert.equal(s.accuracy.toFixed(4), '0.6000');
  assert.deepEqual(s.byType.detection, { total: 2, correct: 1 });
  assert.deepEqual(s.byType.extent, { total: 2, correct: 2 });
  assert.deepEqual(s.byType.change, { total: 1, correct: 0 });
});

test('summarize: empty detail is safe', () => {
  const s = summarize([]);
  assert.equal(s.total, 0);
  assert.equal(s.accuracy, 0);
});

// ---------- triage (healthcare) ----------
test('triage: grades melanoma yes/no like detection', () => {
  const mel = { type: 'triage', answer: 'yes' };
  const nv = { type: 'triage', answer: 'no' };
  assert.equal(grade(mel, 'yes'), true);
  assert.equal(grade(mel, 'Melanoma — so yes'), true);
  assert.equal(grade(mel, 'no'), false);
  assert.equal(grade(nv, 'no'), true);
  assert.equal(grade(nv, 'This is a benign nevus, no'), true);
  assert.equal(grade(nv, 'yes'), false);
  assert.equal(grade(mel, ''), false);
});

test('summarize: includes triage in by_type', () => {
  const s = summarize([
    { type: 'triage', ok: true },
    { type: 'triage', ok: false },
    { type: 'extent', ok: true },
  ]);
  assert.deepEqual(s.byType.triage, { total: 2, correct: 1 });
  assert.equal(s.total, 3);
  assert.equal(s.correct, 2);
});

// ---------- new word types (regression: vocab-aware matching) ----------
test('asymmetry: matches the expected antonym only', () => {
  assert.equal(grade({ type: 'asymmetry', answer: 'asymmetric' }, 'asymmetric'), true);
  assert.equal(grade({ type: 'asymmetry', answer: 'asymmetric' }, 'symmetric'), false);
  assert.equal(grade({ type: 'asymmetry', answer: 'symmetric' }, 'asymmetric'), false);
  assert.equal(grade({ type: 'asymmetry', answer: 'symmetric' }, 'symmetric'), true);
});
test('border: irregular vs smooth', () => {
  assert.equal(grade({ type: 'border', answer: 'irregular' }, 'Irregular.'), true);
  assert.equal(grade({ type: 'border', answer: 'smooth' }, 'smooth oval'), true);
  assert.equal(grade({ type: 'border', answer: 'smooth' }, 'irregular'), false);
});
test('color: one/two/three with word boundaries', () => {
  assert.equal(grade({ type: 'color', answer: 'three' }, 'three'), true);
  assert.equal(grade({ type: 'color', answer: 'two' }, 'two'), true);
  assert.equal(grade({ type: 'color', answer: 'one' }, 'only two shades visible... one'), false); // earliest occurrence wins: 'two'
  assert.equal(grade({ type: 'color', answer: 'two' }, 'only two shades visible... one'), true);
});
