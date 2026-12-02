# Saccade — the eye exam for AI vision

A BYOK eval harness for vision-language models on medical imagery. Every
reference answer comes from the ISIC 2018 challenge's published ground truth —
dermatologist-curated diagnosis labels and expert hand-drawn lesion masks —
established years before any model is graded. No judge model, no labeling
budget, no GPUs.

**Live:** https://saccade.festiya.workers.dev

## The frozen task set

31 tasks from the ISIC 2018 challenge archive (public S3, keyless fetch,
CC BY-NC 4.0):

| Type | Count | Question | Reference answer |
|---|---|---|---|
| Triage | 24 | "Melanoma? yes or no" | Dermatologist-curated diagnosis (challenge ground truth) |
| Extent | 7 | "What % of the image does the lesion cover?" | Expert segmentation mask, measured to a decimal, graded ±10 points |

Ground truth and the thing graded are the same files the challenge used —
answers are not invented, sampled, or judged by another model.

## How it works

- **Browser-side BYOK.** Your provider key (OpenAI / Anthropic / Gemini) goes
  from the run form straight to the provider. Our server never sees it.
  A free baseline runs on Cloudflare Workers AI with no key at all.
- **Frozen set.** Tasks ship as static files (`public/tasks.json` + PNGs).
  Same images, same questions, same answers for every model — nothing
  regenerates, so scores are comparable across time.
- **Deterministic grading.** `public/grader.mjs` — triage is exact-match on one
  word; extent is arithmetic within tolerance. No LLM judges answers.
- **Leaderboard + workspaces.** Results post to a Worker + D1 leaderboard.
  Org API keys (SHA-256 at rest) tag runs to private workspaces; Turnstile
  guards workspace creation.

## Repo layout

- `public/` — the app (vanilla HTML/CSS/JS), the frozen task set, grader.
- `src/worker/index.ts` — leaderboard API, org workspaces, free baseline.
- `scripts/fetch-isic.mjs` — rebuilds the task set from the ISIC 2018 archive
  (reads only the images it ships, via `scripts/lib/ziprange.mjs`, a ZIP/ZIP64
  HTTP-range reader, out of multi-GB remote archives).
- `scripts/ci-eval.mjs` — run the whole set headlessly against any provider
  (CI regression gate for your model).
- `schema.sql` — D1 tables (runs, orgs, org keys, memberships).

## Run it

```bash
npm install
npm test          # grader unit tests
npm run dev       # wrangler dev on :8787
npm run deploy    # wrangler deploy
```

Regenerate the task set from the ISIC archive (network + minutes):

```bash
node scripts/fetch-isic.mjs
```

## Reference model (Modal, free credits)

One command renders 6,240 labeled images from the generator *inside* a Modal
container, repaints the lesion interiors with SDXL inpainting (the inpaint
mask **is** the ground-truth mask, so labels stay exact while the pixels gain
realistic skin texture), LoRA fine-tunes Qwen2-VL-2B-Instruct, and evals on
240 held-out seeds per skill:

```bash
python3 -m modal run scripts/modal_finetune.py          # full pipeline
python3 -m modal run scripts/modal_finetune.py --texture false  # skip SDXL
```

Requires `modal token new` once. Adapter + per-skill eval land on the
`saccade-finetune` Volume; its certified-slice score is the calibration line
for the leaderboard.

## Adding a healthcare domain

The structure is domain-generic: any archive with (a) expert-curated labels or
masks and (b) a license that permits redistribution of the shipped subset can
be added as a new `fetch-*.mjs` script that appends tasks to
`public/tasks.json`. Natural next sets: MURA musculoskeletal radiographs
(Stanford, abnormal/normal per study) and EyePACS diabetic retinopathy grading.
