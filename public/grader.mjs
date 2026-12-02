// Saccade grader — shared by the browser eval runner (public/app.js)
// and the node:test suite (tests/grader.test.mjs). Arithmetic only: no LLM
// judges answers, ever.

export function grade(task, response) {
  const text = String(response || '').toLowerCase();
  const WORD_TYPES = ['detection', 'triage', 'asymmetry', 'border', 'color'];
  if (WORD_TYPES.includes(task.type)) {
    const m = text.match(/\b(yes|no)\b/);
    return m ? m[1] === task.answer : false;
  }
  if (task.type === 'change') {
    const m = text.match(/\b(increase|decrease|same)\b/);
    return m ? m[1] === task.answer : false;
  }
  if (task.type === 'extent') {
    const m = text.match(/-?\d+(\.\d+)?/);
    if (!m) return false;
    return Math.abs(parseFloat(m[0]) - Number(task.answer)) <= (task.tolerance ?? 8);
  }
  return false;
}

export function summarize(detail) {
  const byType = {};
  for (const t of ['detection', 'extent', 'change', 'triage', 'asymmetry', 'border', 'color']) {
    const rows = detail.filter((d) => d.type === t);
    if (rows.length) byType[t] = { total: rows.length, correct: rows.filter((r) => r.ok).length };
  }
  const total = detail.length;
  const correct = detail.filter((r) => r.ok).length;
  return { total, correct, byType, accuracy: total ? correct / total : 0 };
}
