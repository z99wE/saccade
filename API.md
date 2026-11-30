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
secret. The action runs the full 49-task set against your configured model on
every push and fails if overall accuracy drops below `MIN_ACCURACY`.

## Orgs (multi-tenancy)

- `POST /api/orgs` `{name, email, turnstile_token?}` — creates a workspace.
  Returns `api_key` (sk_live_…) and `admin_code` ONCE; only SHA-256 hashes are stored.
- `POST /api/orgs/:id/keys` `{admin_code, name}` — mint another API key.
- `DELETE /api/orgs/:id/keys/:keyId` `{admin_code}` — revoke a key.
- `GET /api/config` — `{turnstile_site_key}` (null until configured).
- Runs: send `Authorization: Bearer sk_live_…` on `POST /api/runs` to tag the run
  to the org. Org runs are excluded from the public leaderboard and visible only
  with a valid org key. Turnstile is enforced when `TURNSTILE_SECRET` is set
  (`wrangler secret put TURNSTILE_SECRET`; site key in `[vars]` as `TURNSTILE_SITE_KEY`).

## Healthcare tasks (ISIC 2018)

`scripts/fetch-isic.mjs` — keyless, idempotent, downloads only the images it
ships by range-reading the multi-GB ISIC archives (`scripts/lib/ziprange.mjs`,
ZIP + ZIP64). Triage answers come from the challenge's dermatologist-curated
ground truth; extent answers from expert segmentation masks. VeriMask
spot-checks do not apply to healthcare tasks (their references cannot be
re-derived from pixels); they are marked by `meta.source: "isic-2018"`.
Data license: CC BY-NC 4.0 — non-commercial use only.
