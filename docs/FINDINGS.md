# Model Evaluation Findings — Saccade

Runs below are public leaderboard rows (https://saccade.festiya.workers.dev/#/leaderboard),
reproducible via `scripts/headless-eval.mjs`. Clinical frozen set = 32 ISIC 2018 images
(24 triage + 8 extent).

## Headless run outputs (committed as JSON)

Verbatim runner outputs live in `docs/results/` — one JSON per model, including
per-task answers, grades, and errors:

- `openrouter-gpt-6.2-astra.json` — **78.1%** (25/32): triage 18/24, extent 7/8, sensitivity 92% / specificity 58%
- `openrouter-claude-sonnet-4.5.json` — 56.3% (18/32): triage 14/24, extent 4/8
- `openrouter-qwen2.5-vl-72b-byo.json` — earlier BYO browser run

## Scores

| Model | Set | Score | Triage | Extent |
|---|---|---|---|---|
| z-ai/glm-5.4 | 100 tasks | **67.0%** (67/100) | 16/34 | **24/28** |
| moonshotai/kimi-k3.1-pro | 100 tasks | 46.0% (46/100) | 17/34 | 8/28 |
| pixtral-12b-2409 | 100 tasks | 50.0% (50/100) | 17/34 | 15/28 |
| **openai/gpt-6.2-astra** | 32 clinical (headless) | **78.1%** (25/32) | 18/24 | 7/8 |
| anthropic/claude-sonnet-4.5 | 32 clinical (headless) | 56.3% (18/32) | 14/24 | 4/8 |
| anthropic/claude-sonnet-4.5 | 32 clinical (browser) | 43.8% (14/32) | 14/24 | 0/8 |
| qwen/qwen3-vl-30b-a3b-instruct | 6-image BYO demo | 66.7% (4/6) | 2/3 | 2/3 |
| qwen/qwen4-max | 32 clinical | 0.0% — all tasks hit provider rate-limit errors | — | — |

## Strengths

- **Benign clearance (specificity) is strong across models.** In the Claude Sonnet run,
  12/12 benign lesions were correctly cleared (100% specificity) — models rarely
  over-call cancer on obviously benign, symmetric, single-shade nevi.
- **Extent estimation is the best-understood capability for mid-size models** —
  glm-5.4 got 24/28 extent tasks within ±8 points, suggesting area estimation from a
  mask-like visual read is comparatively reliable.
- Cheap/small vision models (Qwen3-VL-30B) remain usable for screening-style checks
  (66.7% on a mixed 6-image set) at a fraction of the cost.

## Weaknesses

- **Melanoma sensitivity is the dominant failure mode.** The same Claude Sonnet run that
  cleared 100% of benign lesions caught only **2/12 real cancers (17% sensitivity)** —
  verdict: "dangerous — misses most cancers." A model that says "benign" too often scores
  well on specificity while missing the cases that matter.
- **Small models degrade on subtle visual cues** (asymmetry, border irregularity,
  multi-shade color counting) faster than on coarse area/triage reads.
- **Provider-side failures masquerade as model failures** if unhandled — the 0% qwen run
  was a rate limit, not model behavior; Saccade marks these as task errors instead of
  silently grading them wrong.

## Why errors matter (practical impact)

In screening, a false negative (missed melanoma) delays diagnosis; a false positive
causes anxiety and unnecessary biopsies. Saccade reports both directions separately
(sensitivity/specificity report card) precisely so a model cannot hide misses behind a
high overall score.
