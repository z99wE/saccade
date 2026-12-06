# Saccade — the eye exam for AI vision

**Track:** Visual Problem & Model Evaluation — image family: **dermoscopic skin-lesion imagery**.

**The visual problem, with practical impact:** clinicians and patients increasingly ask
vision-language models to look at a photo of a skin spot and say "cancer or harmless?" —
but a wrong answer is a missed melanoma or a needless panic. Saccade measures whether a
model can actually *see* lesions correctly: triage (melanoma vs. benign), lesion extent
(% of the image covered), asymmetry, border irregularity, and color variegation.

**Live:** https://saccade.festiya.workers.dev · **License:** MIT

![Saccade Score — 3 vision models, 1 frozen exam](docs/saccade-score.gif)

*Three frontier vision models from three companies race the same 12 clinical
tasks in real terminals (`node scripts/score-race.mjs 12`). Every answer is
graded against dermatologist-verified truth — watch the error directions
diverge: one model over-alarms, one misses cancers.*

---

## What makes the evaluation honest

Every reference answer predates any model being graded:

- **Clinical images (32)** come from the ISIC 2018 challenge archive (CC BY-NC 4.0) —
  dermatologist-curated diagnoses and expert hand-drawn segmentation masks.
- **Synthetic images (200 certified + 100,000-task space)** are rendered by a seeded
  procedural generator, so ground truth (area, symmetry, border, color count) is exact
  by construction. Ambiguous parameter regions never ship.
- **Grading is arithmetic, never a judge model.** `public/grader.mjs`: exact one-word
  match for triage/ABCD, numeric tolerance for extent. Validation gate: a no-op model
  scores 0.0%, an oracle scores 100.0% (`node scripts/validate-gate.mjs`).

## Deliverables (pipeline → task outputs → findings)

| Deliverable | Where |
|---|---|
| **Pipeline** | `public/app.js` (browser BYOK runner) · `scripts/headless-eval.mjs` / `scripts/ci-eval.mjs` (headless/CI) · `src/worker/index.ts` (leaderboard API, org workspaces, free baseline) · `scripts/fetch-isic.mjs`, `scripts/render-synthetic-dataset.mjs` (data rebuild) |
| **Task outputs** | `public/tasks.json` + `public/tasks/*.png` (frozen, checksummed in `public/BENCHMARK_MANIFEST.json` — see `BENCHMARK.md`) |
| **Findings on model strengths/weaknesses** | "Findings" below + `docs/FINDINGS.md` + live leaderboard |

### Submission package checklist

1. **Runnable source code** — this repo; setup & run in Quickstart above (tests 23/23, gate nop=0%/oracle=100%).
2. **Sample outputs** — generated tasks: `public/tasks.json` + `public/tasks/`; model evaluation findings: `docs/FINDINGS.md` + live leaderboard.
3. **Validation evidence** — `docs/VALIDATION.md` (test suite output, validation-gate output, benchmark checksums, documented failure cases).
4. **Technical explanation** — `docs/TECHNICAL.md` (visual capabilities, pipeline design, assumptions, reused components, declared models/tools, variation strategy).
5. **Walkthrough demo video** — `docs/walkthrough.webm` (full eval run end-to-end: pick provider, enter key, run 32-task frozen set, results report card).

## Quickstart

```bash
git clone https://github.com/z99wE/saccade.git && cd saccade
npm install                                      # Node 20+, zero Python/GPU needed
npm test                                         # grader + dataset tests
node scripts/validate-gate.mjs                   # sanity gate: nop=0.0%, oracle=100.0%
PROVIDER=openrouter EVAL_MODEL=qwen/qwen3-vl-30b-a3b-instruct \
  OPENROUTER_API_KEY=sk-or-... \
  node scripts/headless-eval.mjs 32              # reproduce a score headlessly
npm run dev                                      # local UI on http://127.0.0.1:8787
npm run deploy                                   # deploy to Cloudflare Workers (free tier)
```

### Docker install (30-second video)

Real commands, real downloads — Docker Desktop, pulling the first image, running the hello-world container:

![Docker install steps](docs/docker-install.mp4)

```bash
docker --version          # confirm the install
docker pull hello-world   # first image download
docker run hello-world    # verify Docker works end-to-end
docker pull alpine        # a real image (13 MB)
```

Or just use the hosted app: open **Test your model**, paste a provider key, run the
frozen 32-task clinical set. To test your own photos, pick "Your own images" and drop
up to 100 images + a `labels.csv` — images stay in your browser, never on our servers.

## Findings — where current vision models stand

From runs on the frozen clinical set (see the live leaderboard for the full table):

- **Strengths:** models reliably clear clearly benign, symmetric, single-shade nevi
  (specificity is high — e.g. 100% benign clearance in our Claude Sonnet 4.5 run) and
  estimate lesion extent within tolerance on clean masks.
- **Weaknesses:** sensitivity on real melanomas is the failure mode (frontier models differ sharply: gpt-6.2-astra caught 92% of cancers at 58% specificity, while Claude Sonnet 4.5 cleared 100% of benign lesions but caught only 2/12 cancers — full outputs in `docs/results/`) — the same run
  caught only 2/12 cancers ("dangerous — misses most cancers"). Smaller/cheaper vision
  models (Qwen3-VL-30B on a 6-image mixed set: 66.7% overall) trade accuracy for cost
  but still miss subtle melanomas. Scores are comparable across models and time because
  the set is frozen and grading is deterministic.

## How it works

```mermaid
%%{init: {"theme":"base","themeVariables":{"primaryColor":"#1a1f2e","primaryTextColor":"#ffffff","primaryBorderColor":"#7ee2a8","lineColor":"#9aa4b2","clusterBkg":"#0d1117","clusterBorder":"#3b4454","edgeLabelBackground":"#0d1117","fontFamily":"Inter,Helvetica,sans-serif","fontSize":"14px"}}}%%
flowchart TB
  subgraph BROWSER["🧑‍💻 USER'S BROWSER — the eval runs here"]
    direction TB
    UI["Run form<br/>provider + API key (never stored)"]
    RUN["Eval runner<br/>concurrency 3 · budget cap · abortable"]
    GRADE["Deterministic grader — public/grader.mjs<br/>arithmetic only · zero AI judge"]
    UI --> RUN --> GRADE
  end

  subgraph TASKS["🔒 FROZEN TASK SET — static assets, checksummed"]
    TASKSDB["public/tasks.json + PNGs<br/>32 clinical (ISIC 2018) + 200 certified synthetic<br/>+ 100,000-task seeded space"]
  end

  subgraph PROVIDERS["☁️ MODEL PROVIDERS — user's own key, direct"]
    P["OpenAI · Anthropic · Gemini · Mistral<br/>Groq · NVIDIA · OpenRouter"]
  end

  subgraph WORKER["⚡ CLOUDFLARE WORKER — free tier (src/worker)"]
    API["Leaderboard API<br/>/api/runs · org workspaces · feedback inbox"]
    FREE["Free no-key baseline<br/>Workers AI"]
    GATE["Validation gate<br/>nop = 0% · oracle = 100%"]
  end

  subgraph DB["🗄️ D1 DATABASE — aggregates only, never keys/images"]
    T1[("runs")]
    T2[("orgs + SHA-256 hashed keys")]
    T3[("feedback (hashed IP)")]
  end

  TASKS -->|"images + questions"| RUN
  RUN ==>|"image + question<br/>Bearer: user's key"| P
  P -.->|"answer text"| GRADE
  GRADE ==>|"aggregate score only"| API
  API --> T1 & T2 & T3
  FREE --> API
  GATE -.-> GRADE

  classDef user fill:#1f6f54,stroke:#7ee2a8,color:#ffffff,stroke-width:2px
  classDef data fill:#233a8f,stroke:#7ea8ff,color:#ffffff,stroke-width:2px
  classDef prov fill:#5b2a49,stroke:#ff9ec4,color:#ffffff,stroke-width:2px
  classDef infra fill:#3a2f14,stroke:#ffd166,color:#ffffff,stroke-width:2px
  classDef store fill:#2c2f36,stroke:#c9d1d9,color:#ffffff,stroke-width:2px
  class UI,RUN,GRADE user
  class TASKSDB data
  class P prov
  class API,FREE,GATE infra
  class T1,T2,T3 store
```

- **Browser-side BYOK.** Your provider key goes from the run form straight to the
  provider (enforced by a strict CSP `connect-src` allowlist). Our server never sees it.
  A free baseline runs on Cloudflare Workers AI with no key.
- **Frozen set.** Tasks ship as static files; nothing regenerates, so scores are
  comparable across time and labs.
- **Leaderboard + workspaces.** Results post to a Worker + D1 leaderboard. Org API keys
  (SHA-256 at rest, shown once) scope runs to private workspaces; Turnstile guards
  workspace creation; rate limits per IP.

## Security & privacy

- Keys never leave your browser and are never persisted (no localStorage/cookies).
- Uploaded images are processed in-memory and sent only to your chosen provider.
- The database stores aggregate scores, hashed org keys, and hashed-IP feedback only —
  no keys, no images. See `SECURITY.md` and the Privacy page in the app.

## Repo layout

- `public/` — the app (vanilla HTML/CSS/JS), frozen task set, grader
- `src/worker/index.ts` — leaderboard API, org workspaces, feedback inbox, free baseline
- `scripts/` — data fetch/render, headless + CI eval, validation gate, benchmark manifest
- `schema.sql`, `schema-orgs.sql`, `schema-feedback.sql` — D1 schemas
- `API.md` — HTTP API reference · `BENCHMARK.md` — versioning & audit trail

## Contributing

See `CONTRIBUTING.md`. Please read `SECURITY.md` before opening issues about
vulnerabilities (report privately first).

## License

MIT — see `LICENSE`.
