# Validation Evidence — Saccade

All commands run from the repository root on Node 20+. Outputs below are captured verbatim.

## 1. Test suite

```bash
$ npm test
ℹ tests 23
ℹ pass 23
ℹ fail 0
```

Covers the deterministic grader (`tests/grader.test.mjs`): exact one-word matching for
triage/ABCD vocab (longest-match-first so "asymmetric" beats "symmetric"), extent numeric
tolerance (±8 points default), malformed-answer fail-safe behavior, plus dataset
integrity tests.

## 2. Validation gate (model-independent reference check)

```bash
$ node scripts/validate-gate.mjs
Validation Gate (10232 tasks: 32 clinical + 200 synthetic + 10000 commercial)
  nop    accuracy: 0% (0/10232)
  oracle accuracy: 100% (10232/10232)
PASS: nop=0%, oracle=100%
```

A no-op model scores 0.0% and an oracle scores 100.0% across all 10,232 tasks — the
reference answers are checkable independently of any model under test.

## 3. Benchmark integrity

`public/BENCHMARK_MANIFEST.json` pins SHA-256 checksums of the frozen task set, the
certified synthetic slice, the grader, and the generator (`node scripts/benchmark-manifest.mjs`
regenerates). Any published score can be replayed: same seeds → same images → same
questions → same answers → same grades. See `BENCHMARK.md`.

## 4. Known failure cases (documented, with handling)

| Failure case | Behavior | Handling |
|---|---|---|
| Provider rate limit (e.g. new-account 20 req/min) | Task marked errored, run continues; surfaced in results note | `withRetry` linear backoff on 429/5xx; per-task error count shown |
| Provider returns malformed answer | Graded incorrect (fail-safe: no match → wrong) | No partial credit; grader never throws on bad output |
| BYO image unreadable/oversized (>10 MB) | Skipped at upload with status message | Client-side validation before any request |
| CSP blocks inline styles | None — all styling is class-based | Verified: 0 CSP violations in headless Chromium against live CSP |
| Budget cap exceeded | Run stops before overshooting; note explains | Estimated spend tracked per task from provider prices |
