# Contributing to Saccade

Thanks for helping make AI vision evaluation honest. This project is a research /
education tool — not a medical device.

## Getting started

```bash
git clone https://github.com/z99wE/saccade.git && cd saccade
npm install
npm test                       # must pass
node scripts/validate-gate.mjs # nop=0.0%, oracle=100.0%
npm run dev                    # local UI on http://127.0.0.1:8787
```

## What we welcome

- **New image families / task sets** — any archive with expert-curated labels or masks
  and a redistribution-friendly license: add a `scripts/fetch-*.mjs` that appends to
  `public/tasks.json`, plus tests. (Candidates listed in the README.)
- **Grader improvements** — must stay deterministic (no LLM judges) and must keep the
  validation gate at nop=0% / oracle=100%.
- **Runner/UX fixes** — the app is vanilla HTML/CSS/JS in `public/`; keep all styling
  class-based (the CSP blocks inline styles) and keys/images client-side only.
- **Docs** — clearer explanations beat clever ones.

## Rules

- Never commit API keys, `eval-results/`, or user images. `.env` and `demo/` are gitignored.
- Worker changes: parameterized SQL only, strict input allowlists, rate limits, no logging
  of request headers/bodies.
- Tests: `npm test` must pass; keep the grader shared between browser and Node
  (`public/grader.mjs` is imported by `tests/`).

## Pull requests

1. Fork, branch (`feat/...`, `fix/...`), keep PRs small and described.
2. Include before/after output for eval-affecting changes (run `scripts/headless-eval.mjs`).
3. One reviewer approval is enough; be kind in review.
