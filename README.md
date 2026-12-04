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

```mermaid
flowchart LR
  A["10,000 PathMNIST (CC BY 4.0)<br/>+ 32 ISIC 2018<br/>+ 100,000+ Synthetic"] --> B["Model Under Test<br/>(OpenRouter / Mistral / Groq / NIM)"]
  B --> C["Deterministic Grader<br/>(public/grader.mjs — Zero AI Judge)"]
  C --> D["Validation Gate<br/>(nop=0% · oracle=100%)"]
  C --> E["Live Leaderboard<br/>(Cloudflare Workers + D1)"]
```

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

## Run & reproduce any score

```bash
git clone https://github.com/souvikchakraborty/saccade.git && cd saccade
npm install                                      # Node 20+, zero Python/GPU needed
npm test                                         # deterministic grader + dataset tests
node scripts/validate-gate.mjs                   # sanity gate: nop=0.0%, oracle=100.0%
PROVIDER=openrouter EVAL_MODEL=qwen/qwen4-max \
  OPENROUTER_API_KEY=sk-or-... \
  node scripts/headless-eval.mjs 100             # reproduce any leaderboard score
npm run dev                                      # local UI on http://127.0.0.1:8787
npm run deploy                                   # deploy to Cloudflare Workers
```

Regenerate the task set from the ISIC archive (network + minutes):

```bash
node scripts/fetch-isic.mjs
```

## Frequently asked questions

**What does Saccade actually test?**
It shows an AI model real skin lesion photos and asks five simple questions: Is it cancer or harmless? How much of the photo does it cover? Is the shape even? Is the edge smooth or jagged? How many colors are inside?

**Where do the right answers come from?**
Real doctors already diagnosed the clinical photos years ago, and the generated photos are built with exact math. No AI grades another AI.

**How is the score calculated?**
It is the percentage of questions the model gets right. For cancer vs. harmless, we also check how many real cancers the model catches and how many harmless moles it clears, so a model cannot cheat by calling everything cancer.

**Can I test my own photos?**
Yes. On the Run page, pick "Your own images", drop up to 100 photos with a simple `labels.csv` file, and run it. Your photos stay in your browser and are never uploaded to our servers.

**Why does it cost me nothing to host?**
Your API key and your photos go straight from your browser to your AI provider. Our servers only store public benchmark scores.

The structure is domain-generic: any archive with (a) expert-curated labels or
masks and (b) a license that permits redistribution of the shipped subset can
be added as a new `fetch-*.mjs` script that appends tasks to
`public/tasks.json`. Natural next sets: MURA musculoskeletal radiographs
(Stanford, abnormal/normal per study) and EyePACS diabetic retinopathy grading.
