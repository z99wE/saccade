// imagInativ Worker — leaderboard API + VeriMask verification + live flood watch.
//
// Frontier-model evals run IN THE USER'S BROWSER with their own key (BYOK):
// keys never touch our servers. The Worker stores results — and *trust-tests*
// them: submitted runs are spot-checked against VeriMask, the deterministic
// water-mapping engine, with re-derived answers cached in D1 so repeated
// verification costs O(1) lookups (stays inside free-tier CPU limits).
//
// Security posture (free-tier honest):
// - Strict allowlist validation on every input; parameterized SQL only.
// - Best-effort in-memory rate limiting per isolate (Turnstile/DO = prod path).
// - Static security headers via public/_headers (CSP, nosniff, DENY framing).

import { verifyPng } from '../engine/verimask.mjs';

interface Env {
  DB: D1Database;
  AI: Ai;
  ASSETS: Fetcher;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

// ---- best-effort in-memory rate limiting (per isolate) ----
const buckets = new Map<string, { count: number; reset: number }>();
function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return false;
  }
  b.count++;
  return b.count > max;
}
const clientIp = (req: Request) => req.headers.get('cf-connecting-ip') ?? 'unknown';

// ---- frozen benchmark, served from static assets ----
type Task = { id: string; type: string; answer: number | string; tolerance?: number; images: string[]; question: string; meta?: Record<string, unknown> };
let taskCache: Map<string, Task> | null = null;
async function loadTasks(env: Env): Promise<Map<string, Task>> {
  if (taskCache) return taskCache;
  const res = await env.ASSETS.fetch(new URL('/tasks.json', 'https://local'));
  const data: any = await res.json();
  taskCache = new Map(data.tasks.map((t: Task) => [t.id, t]));
  return taskCache;
}

// VeriMask answer for an extent task — computed once per task, cached in D1.
// Spot-checks stay inside the free-tier CPU budget: first submissions compute
// a couple of answers, every later run is a lookup.
async function verimaskAnswer(env: Env, task: Task): Promise<number | null> {
  const hit = await env.DB.prepare(
    'SELECT water_fraction FROM verimask_cache WHERE task_id = ?'
  ).bind(task.id).first<{ water_fraction: number }>();
  if (hit) return hit.water_fraction;
  try {
    const imgRes = await env.ASSETS.fetch(new URL(task.images[0], 'https://local'));
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const { threshold, water_fraction } = await verifyPng(buf);
    await env.DB.prepare(
      'INSERT OR IGNORE INTO verimask_cache (task_id, threshold, water_fraction, computed_at) VALUES (?, ?, ?, ?)'
    ).bind(task.id, threshold, water_fraction, new Date().toISOString()).run();
    return water_fraction;
  } catch {
    return null;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // ---- POST /api/runs — store a completed eval run (spot-verified) ----
    if (url.pathname === '/api/runs' && req.method === 'POST') {
      if (rateLimited(`runs:${clientIp(req)}`, 20, 60_000)) {
        return json({ error: 'too many submissions, slow down' }, 429);
      }
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const PROVIDERS = new Set(['OpenAI', 'Anthropic', 'Gemini', 'Workers AI (free baseline)']);
      const provider = String(body.provider ?? '').slice(0, 40);
      const model = String(body.model ?? '').replace(/[^\w.\-/:@ ]/g, '').slice(0, 80);
      const total = Number(body.total);
      const correct = Number(body.correct);
      const duration = Number(body.duration_ms);
      const byTypeObj = typeof body.by_type === 'object' && body.by_type !== null ? body.by_type : {};
      const byType: Record<string, { total: number; correct: number }> = {};
      for (const t of ['detection', 'extent', 'change']) {
        const v = byTypeObj[t];
        if (v && Number.isFinite(v.total) && Number.isFinite(v.correct) && v.total >= 0 && v.correct >= 0 && v.correct <= v.total) {
          byType[t] = { total: Math.min(v.total, 1000), correct: Math.min(v.correct, v.total) };
        }
      }
      if (!PROVIDERS.has(provider) || !model || !Number.isFinite(total) || total <= 0 || total > 1000 ||
          !Number.isFinite(correct) || correct < 0 || correct > total) {
        return json({ error: 'invalid run payload' }, 400);
      }

      // ---- spot-verification: claimed extent answers vs VeriMask ----
      // Sample at most 2 tasks per submission (CPU budget); answers cached in D1.
      let verifiedTotal: number | null = null;
      let verifiedCorrect: number | null = null;
      const responses = Array.isArray(body.responses) ? body.responses.slice(0, 100) : [];
      if (responses.length) {
        const tasks = await loadTasks(env);
        const extentResponses = responses
          .filter((r: any) => r && typeof r.id === 'string' && typeof r.response === 'string')
          // real Sentinel-2 tasks are graded against ESA SCL water, not Otsu on
          // the true-color pixels — VeriMask spot-checks synthetic tasks only
          .filter((r: any) => tasks.get(r.id)?.type === 'extent' && tasks.get(r.id)?.meta?.source !== 'sentinel-2')
          .slice(0, 2);
        if (extentResponses.length) {
          verifiedTotal = extentResponses.length;
          verifiedCorrect = 0;
          for (const r of extentResponses) {
            const task = tasks.get(r.id);
            const vm = await verimaskAnswer(env, task!);
            if (vm === null) continue;
            const claimed = parseFloat(String(r.response).match(/-?\d+(\.\d+)?/)?.[0] ?? 'NaN');
            const refPct = +(vm * 100).toFixed(1);
            if (Number.isFinite(claimed) && Math.abs(claimed - refPct) <= (task!.tolerance ?? 8)) {
              verifiedCorrect++;
            }
          }
        }
      }

      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO runs (id, provider, model, total, correct, by_type, duration_ms, created_at, verified_total, verified_correct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(id, provider, model, total, correct, JSON.stringify(byType), Number.isFinite(duration) ? Math.min(duration, 3_600_000) : null, new Date().toISOString(), verifiedTotal, verifiedCorrect)
        .run();
      return json({ ok: true, id, verified_total: verifiedTotal, verified_correct: verifiedCorrect }, 201);
    }

    // ---- GET /api/runs — leaderboard (paginated) ----
    if (url.pathname === '/api/runs' && req.method === 'GET') {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
      const offset = Math.max(parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0);
      const { results } = await env.DB.prepare(
        'SELECT id, provider, model, total, correct, by_type, duration_ms, created_at, verified_total, verified_correct FROM runs ORDER BY created_at DESC LIMIT ? OFFSET ?'
      )
        .bind(limit, offset)
        .all();
      return json({ runs: results, limit, offset });
    }

    // ---- GET /api/floods — live flood warnings (NOAA/NWS, no key, edge-cached 10 min) ----
    if (url.pathname === '/api/floods' && req.method === 'GET') {
      const cache = caches.default;
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const nws = await fetch('https://api.weather.gov/alerts/active?event=Flood%20Warning', {
          headers: { 'user-agent': 'imaginativ-evals/0.1 (github.com/z99wE/imaginativ)', accept: 'application/geo+json' },
        });
        if (!nws.ok) return json({ error: `NWS ${nws.status}` }, 502);
        const data: any = await nws.json();
        const features = data.features ?? [];
        const byState = new Map<string, number>();
        let areas = 0;
        for (const f of features) {
          const desc: string = f.properties?.areaDesc ?? '';
          for (const a of desc.split(';')) {
            areas++;
            const st = a.trim().split(',').pop()?.trim();
            if (st) byState.set(st, (byState.get(st) ?? 0) + 1);
          }
        }
        const top = [...byState.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
          .map(([state, n]) => ({ state, warnings: n }));
        const payload = json({
          source: 'NOAA/NWS api.weather.gov (no key)',
          active_warnings: features.length,
          areas_affected: areas,
          top_states: top,
          updated: new Date().toISOString(),
        });
        payload.headers.set('cache-control', 'public, max-age=600');
        await cache.put(req, payload.clone());
        return payload;
      } catch (err: any) {
        return json({ error: String(err?.message ?? 'upstream failed') }, 502);
      }
    }

    // ---- POST /api/baseline — free Workers AI vision model (no key needed) ----
    if (url.pathname === '/api/baseline' && req.method === 'POST') {
      if (rateLimited(`baseline:${clientIp(req)}`, 30, 60_000)) {
        return json({ error: 'baseline rate limit reached (protecting free Workers AI quota) — retry in a minute' }, 429);
      }
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const question = String(body.question ?? '').slice(0, 2000);
      const image = String(body.image ?? '');
      const b64 = image.includes(',') ? image.split(',')[1] : image;
      if (!question || !b64 || b64.length > 4_000_000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
        return json({ error: 'image and question required (max ~3MB image)' }, 400);
      }
      const dataUri = `data:image/png;base64,${b64}`;
      let out: any;
      try {
        out = await env.AI.run('@cf/mistralai/mistral-small-3.1-24b-instruct', {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: dataUri } },
                { type: 'text', text: question },
              ],
            },
          ],
          max_tokens: 64,
        });
      } catch (err: any) {
        const msg = String(err?.message ?? err);
        if (/5016|agree/i.test(msg)) {
          return json(
            { error: 'This Workers AI model needs a one-time license agreement on the Cloudflare account (Dashboard → Workers & Pages → Workers AI).' },
            503
          );
        }
        throw err;
      }
      const text =
        typeof out === 'string'
          ? out
          : out?.response ??
            out?.result?.response ??
            out?.choices?.[0]?.message?.content ??
            JSON.stringify(out);
      return json({ text });
    }

    // ---- POST /api/verify — VeriMask: deterministic water mapping (no model, no GPU) ----
    if (url.pathname === '/api/verify' && req.method === 'POST') {
      if (rateLimited(`verify:${clientIp(req)}`, 60, 60_000)) {
        return json({ error: 'rate limit reached — retry in a minute' }, 429);
      }
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const image = String(body.image ?? '');
      const b64 = image.includes(',') ? image.split(',')[1] : image;
      if (!b64 || b64.length > 4_000_000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
        return json({ error: 'PNG image required as base64 (max ~3MB)' }, 400);
      }
      try {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const { width, height, threshold, water_fraction, unimodal, duration_ms } = await verifyPng(bytes);
        return json({ width, height, threshold, water_fraction, unimodal, duration_ms });
      } catch (err: any) {
        return json({ error: String(err?.message ?? 'decode failed') }, 400);
      }
    }

    return json({ error: 'not found' }, 404);
  },
};
