# imagInativ Public API

Free, keyless (except where noted), no account. Base URL:
`https://imaginativ.festiya.workers.dev`

## POST /api/verify — VeriMask water mapping

Deterministic water-mapping for any PNG: minimal PNG decode → Otsu global
threshold → water fraction. No model, no GPU, <1 ms CPU for a 256px tile.

```bash
curl -X POST https://imaginativ.festiya.workers.dev/api/verify \
  -H 'content-type: application/json' \
  -d "{\"image\":\"$(base64 -i tile.png)\"}"
```

```json
{
  "width": 256, "height": 256,
  "threshold": 70,
  "water_fraction": 0.4494,
  "unimodal": false,
  "duration_ms": 0
}
```

Semantics: water = pixels darker than the Otsu threshold (SAR backscatter
convention). `unimodal: true` means the image has no separable water/land
classes — the engine reports 0 rather than inventing a threshold.
Rate limit: 60 req/min/IP.

## GET /api/floods — live flood warnings

Active NOAA/NWS Flood Warnings, no key, edge-cached 10 minutes.

```bash
curl https://imaginativ.festiya.workers.dev/api/floods
```

## GET /api/runs — leaderboard

```bash
curl 'https://imaginativ.festiya.workers.dev/api/runs?limit=50&offset=0'
```

Runs that submitted per-task responses carry `verified_total` /
`verified_correct`: how many extent answers were spot-checked server-side
against VeriMask and whether they matched.

## CI: run the benchmark as a regression suite

Copy `workflows/eval.yml` into your repo, add `OPENAI_API_KEY` as a repo
secret. The action runs the full 44-task set against your configured model on
every push and fails if overall accuracy drops below `MIN_ACCURACY`.
