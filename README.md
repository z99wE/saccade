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
  80 tasks: 44 synthetic flood-vision (20 detection · 14 extent · 10 change),
  5 real Sentinel-2 (2 extent · 3 detection), 31 healthcare dermoscopy from
  ISIC 2018 (24 melanoma-triage · 7 expert-mask extent) + mask overlays.
  Real tasks are generated keylessly from Sentinel-2 L2A COGs on AWS Open Data
  (`scripts/fetch-sentinel2.mjs`): reference masks come from ESA's scene
  classification (SCL water class), cross-checked against MNDWI (Green−SWIR).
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

## Real data (free, in order of setup cost)

- **Tier 1 — NASA GIBS (no account at all):** `npm run fetch:real` pulls real
  MODIS true-color tiles (WMTS, no key) for a bbox + date, auto-scanning a
  14-day window for the best-covered day. Note: optical layers are genuinely
  black during monsoon season over South Asia — cloud kills optical sensing,
  which is the reason this pipeline is SAR-first.
- **Tier 2 — Sentinel-1 SAR (one free registration):** `npm run fetch:sar`
  searches Copernicus Data Space for GRD products over the flood zone. Needs a
  free account (`CDSE_USERNAME`/`CDSE_PASSWORD` env vars). The downloaded GRD
  tiles feed the same Otsu water-mask math as the synthetic generator, giving
  deterministic ground truth on real events.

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
