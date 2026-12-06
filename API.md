# Saccade API

Base: `https://saccade.festiya.workers.dev` · all endpoints JSON · no auth
required for public reads (org keys optional, Bearer).

## POST /api/runs — store a completed eval run

```bash
curl -X POST https://saccade.festiya.workers.dev/api/runs \
  -H 'content-type: application/json' \
  -d '{"provider":"OpenAI","model":"gpt-4o-mini","total":31,"correct":27,"by_type":{"triage":{"total":24,"correct":21},"extent":{"total":7,"correct":6}},"duration_ms":91000}'
```

Validation: provider ∈ {OpenAI, Anthropic, Gemini, Workers AI (free baseline), Custom (OpenAI-compatible), Mistral, OpenRouter};
model ≤ 80 chars; 0 < total ≤ 1000; 0 ≤ correct ≤ total. Optional
`Authorization: Bearer <org key>` scopes the run to that org (hidden from the
public leaderboard). Rate limit: 20 req/min/IP. Returns `201 {ok, id, org}`.

## GET /api/runs — leaderboard (paginated)

```bash
curl 'https://saccade.festiya.workers.dev/api/runs?limit=50&offset=0'
```

Returns public (non-org) runs, newest first: `{runs: [{id, provider, model,
total, correct, by_type, duration_ms, created_at}], next_offset}`. With an org
key, returns that org's runs instead (private). Limit ≤ 100.

## POST /api/orgs — create a workspace

```bash
curl -X POST https://saccade.festiya.workers.dev/api/orgs \
  -H 'content-type: application/json' \
  -d '{"name":"Acme Diagnostics","email":"you@company.com"}'
```

Returns `201 {api_key, admin_code}` — both shown exactly once, stored only as
SHA-256 hashes. When Turnstile is configured on the deployment, a valid token
is required. Rate limit: 5 req/hour/IP.

## POST /api/orgs/keys — mint a key (admin)

Bearer: admin code. Body: `{label?}`. Returns a new org API key (shown once).

## DELETE /api/orgs/keys — revoke a key (admin)

Bearer: admin code. Body: `{key_id}`.

## GET /api/config — public deployment config

Returns `{turnstile_site_key?}` — the runner uses it to decide whether to
render the Turnstile widget.

## GET /tasks.json — the frozen task set

Public static file: `{generated_at, seed, count, tasks: [{id, type, images,
question, answer, tolerance?, meta}]}` — the same file the browser runner and
`scripts/ci-eval.mjs` read. Answers are ISIC 2018 challenge ground truth
(dermatologist-curated triage labels; expert segmentation masks for extent
tasks). No endpoint re-derives answers: references are frozen, not computed.

## Free baseline (no key)

Select "Cloudflare Workers AI" in the runner — the Worker proxies the 31 tasks
to a hosted open model under its own free-tier AI allocation. Same grading,
same leaderboard.
