# imagInativ — vision evals for climate imagery

A BYOK eval harness for vision-language models on flood imagery. Every reference
answer is computed by deterministic geometry (not labeled, not judged by a model)
and cross-checked by an independent pixel classifier (IoU ≥ 0.995) before shipping.

**Free tier only:** Cloudflare Workers + D1 + Workers AI. No GPUs anywhere —
frontier-model inference runs in the user's browser with their own API key
(keys never touch the server).

## Stack

- `scripts/generate-tasks.mjs` — deterministic benchmark generator. Renders SAR-like
  256×256 scenes from seeded geometry (blobs/rivers), derives the water mask by
  construction, cross-checks it against a brightness-threshold classifier, and emits
  44 tasks (20 detection · 14 extent · 10 change) + ground-truth mask overlays.
- `public/` — static UI (vanilla HTML/CSS/JS, built from DESIGN.md) + frozen
  benchmark (`tasks.json`, `tasks/*.png`).
- `src/worker/index.ts` — Worker API: `POST/GET /api/runs` (D1 leaderboard) and
  `POST /api/baseline` (free Workers AI vision row).
- `schema.sql` — D1 schema (single `runs` table).

## Run it

```bash
npm install
npm run generate          # rebuild the frozen benchmark (deterministic, seed 20260512)
npx wrangler d1 execute imaginativ --local --file=./schema.sql
npm run dev               # http://localhost:8787
```

## Deploy

```bash
npm run db:init           # remote D1 schema (once)
npm run deploy
```

## Grading

| Type | Method |
|---|---|
| Detection | exact match, one word (yes/no); 8 of 20 rows are water-free calibration rows |
| Extent | numeric within ±8 percentage points of the mask-derived fraction |
| Change | exact match (increase/decrease/same) between two-date scenes |

No LLM judges answers. Arithmetic does.
