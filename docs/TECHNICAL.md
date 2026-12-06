# Technical Explanation — Saccade

## The chosen visual problem

**Image family:** dermoscopic skin-lesion photography (plus a procedurally rendered
synthetic dermoscopy space).

**Problem with practical impact:** patients and clinicians ask vision models to triage
"cancer or harmless?" from a phone photo. A false negative is a missed melanoma. Saccade
quantifies whether frontier multimodal models can *see* lesions correctly.

**Visual capabilities tested** (each needs real image understanding, not text priors):

| Capability | Task | Reference answer |
|---|---|---|
| Binary clinical classification | Triage: melanoma yes/no | Dermatologist-curated ISIC 2018 labels |
| Quantitative area estimation | Extent: % of image covered | Expert segmentation mask, measured to a decimal, ±8 tolerance |
| Symmetry judgment | asymmetric vs symmetric | Generator mask-area ratio (synthetic) |
| Border texture reading | irregular vs smooth | Generator wobble amplitude (synthetic) |
| Color counting | one / two / three pigment shades | Generator shade count (synthetic) |

## Pipeline (automated, reproducible)

1. **Data acquisition** — `scripts/fetch-isic.mjs` pulls only the shipped subset from the
   ISIC 2018 archive via HTTP-range reads (`scripts/lib/ziprange.mjs`, a ZIP/ZIP64 reader,
   avoiding multi-GB downloads). `scripts/render-synthetic-dataset.mjs` /
   `scripts/generate-tasks.mjs` render the synthetic space from seeds (family = seed % 5).
2. **Task packaging** — frozen `public/tasks.json` + PNGs, checksummed in
   `public/BENCHMARK_MANIFEST.json`.
3. **Evaluation** — `public/app.js` (browser BYOK runner, concurrency 3, abortable,
   budget-capped) or `scripts/headless-eval.mjs` / `scripts/ci-eval.mjs` (headless/CI).
4. **Grading** — `public/grader.mjs`, shared verbatim between browser and Node tests.
   Arithmetic only; no LLM judges.
5. **Reporting** — results view in-app; optional leaderboard post to the Worker + D1.

## Reference answers — established independently of the model

Clinical answers are the challenge's published ground truth (established years before any
model was graded). Synthetic answers are exact by construction (seeded geometry rendered
to rasters; the generator computes the answer at render time). The validation gate
(`scripts/validate-gate.mjs`) proves the checker end-to-end: nop = 0%, oracle = 100%.

## Core assumptions

- The model under test answers in natural language; the grader extracts one word / one
  number with regexes and fails safe (no match → incorrect).
- Extent answers are graded within ±8 percentage points of the mask-measured truth.
- Provider APIs are OpenAI-compatible chat completions with `image_url` content parts.

## Reused components

- Cloudflare Workers + D1 (free tier) for the leaderboard API, org workspaces, feedback
  inbox, and the free Workers AI baseline. No R2, no paid services.
- Cloudflare Turnstile (free) for human verification on signup/feedback when configured.
- Vanilla HTML/CSS/JS frontend — no framework, no build step; CSP-strict (class-based
  styling only).

## Model choices (models under test)

Evaluated via OpenRouter: `anthropic/claude-sonnet-4.5`, `qwen/qwen4-max`,
`qwen/qwen3-vl-30b-a3b-instruct`, `moonshotai/kimi-k3.1-pro`, `z-ai/glm-5.4`,
`pixtral-12b-2409`. See `docs/FINDINGS.md` for results.

## Declared tools

- Playwright (headless Chromium) for UI verification and demo recordings.
- Provider APIs via user-supplied keys (BYOK) — keys never leave the browser.
- Wrangler CLI for deploys; Docker for local verification of the replay instructions.

## Task variation strategy

Synthetic tasks vary along seeded axes (lesion geometry, pigment shades, border wobble,
asymmetry ratio, coverage %) with exclusion zones so no task ships unless its answer is
visually unambiguous — variation is substantive (different rules/behaviors), not rewording.
