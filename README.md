# Saccade — the eye exam for AI vision

A BYOK eval harness for vision-language models on synthetic scenes and medical
imagery. Every reference answer is computed by deterministic geometry or taken
from expert annotation (not labeled ad hoc, not judged by a model) and
cross-checked by an independent pixel classifier (IoU ≥ 0.995) before shipping.

**Free tier only:** Cloudflare Workers + D1 + Workers AI. No GPUs anywhere —
frontier-model inference runs in the user's browser with their own API key
(keys never touch the server).

## Stack

- `scripts/generate-tasks.mjs` — deterministic benchmark generator. Renders
  256×256 scenes from seeded geometry (blobs/channels), derives the water mask by
  construction, cross-checks it against a brightness-threshold classifier, and emits
  44 synthetic tasks (20 detection · 14 extent · 10 change) + mask overlays.
- `scripts/fetch-isic.mjs` — 31 healthcare tasks from the ISIC 2018 challenge
  archive (public S3, keyless, CC BY-NC 4.0): 24 melanoma-triage (dermatologist-
  curated labels) + 7 lesion-coverage extents (expert segmentation masks).
  Reads only the images it ships, via `scripts/lib/ziprange.mjs` (ZIP + ZIP64
  range-reader) out of multi-GB remote archives.
- `public/` — static UI (vanilla HTML/CSS/JS, built from DESIGN.md) + frozen
  benchmark (`tasks.json`, `tasks/*.png`).
- `src/worker/index.ts` — Worker API: `POST/GET /api/runs` (D1 leaderboard) and
  `POST /api/baseline` (free Workers AI vision row).
- `schema.sql` — D1 schema (single `runs` table).

## Run it

```bash
npm install
npm run generate          # rebuild the frozen benchmark (deterministic, seed 20260512)
npx wrangler d1 execute saccade --local --file=./schema.sql
npm run dev               # http://localhost:8787
```

## Deploy

```bash
npm run db:init           # remote D1 schema (once)
npm run deploy
```


## Security posture (honest)

- BYOK: keys are used only in the browser, directly against the provider; the
  server never sees them.
- Strict CSP (`public/_headers`), `X-Frame-Options: DENY`, `nosniff`,
  referrer policy, allowlisted provider endpoints in `connect-src`.
- API inputs are allowlist-validated; `by_type` is re-derived server-side, not
  trusted from the client; all SQL is parameterized; pagination capped.
- Rate limiting is **in-memory per isolate** — best-effort on the free tier.
  For production-grade limits, add Cloudflare Turnstile or a Durable Object
  limiter (both require paid/free-with-limits setup, documented as the known
  scaling gap).

## Tests

```bash
npm test   # node:test — grading rules, word-boundary edge cases, rollups
```


## Grading

| Type | Method |
|---|---|
| Detection | exact match, one word (yes/no); 8 of 20 rows are water-free calibration rows |
| Extent | numeric within ±8 percentage points of the mask-derived fraction |
| Change | exact match (increase/decrease/same) between two-date scenes |

No LLM judges answers. Arithmetic does.
