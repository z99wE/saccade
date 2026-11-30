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
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

// ---- org auth (multi-tenancy) ----
async function sha256hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(bytes = 24): string {
  const raw = new Uint8Array(bytes);
  crypto.getRandomValues(raw);
  return [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// plaintext key format: sk_live_<48 hex>; stored as sha-256, prefix kept for display
const newApiKey = () => `sk_live_${randomToken(24)}`;
const newAdminCode = () => `admin_${randomToken(12)}`;

async function turnstileOk(token: string, ip: string, env: Env): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true; // not configured (dev) — allow
  if (!token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    const out: any = await res.json();
    return !!out.success;
  } catch {
    return false;
  }
}

// Bearer org API key -> org_id (null when absent/invalid)
async function orgFromRequest(req: Request, env: Env): Promise<string | null> {
  const auth = req.headers.get('authorization') ?? '';
  const m = auth.match(/^Bearer\s+(sk_live_[0-9a-f]{48})$/i);
  if (!m) return null;
  const hash = await sha256hex(m[1].toLowerCase());
  const row = await env.DB.prepare(
    'SELECT org_id FROM org_keys WHERE key_hash = ? AND revoked = 0'
  ).bind(hash).first<{ org_id: string }>();
  if (row) {
    await env.DB.prepare('UPDATE org_keys SET last_used_at = ? WHERE key_hash = ?')
      .bind(new Date().toISOString(), hash).run();
  }
  return row?.org_id ?? null;
}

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
      for (const t of ['detection', 'extent', 'change', 'triage']) {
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
          // VeriMask (Otsu water mapping) applies to SYNTHETIC tasks only.
          // Sentinel-2 tasks are SCL-graded; ISIC tasks are expert-mask-graded —
          // their references can't be re-derived from pixels here.
          .filter((r: any) => tasks.get(r.id)?.type === 'extent' && !tasks.get(r.id)?.meta?.source)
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
      const orgId = await orgFromRequest(req, env); // null = public submission
      await env.DB.prepare(
        'INSERT INTO runs (id, provider, model, total, correct, by_type, duration_ms, created_at, verified_total, verified_correct, org_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(id, provider, model, total, correct, JSON.stringify(byType), Number.isFinite(duration) ? Math.min(duration, 3_600_000) : null, new Date().toISOString(), verifiedTotal, verifiedCorrect, orgId)
        .run();
      return json({ ok: true, id, verified_total: verifiedTotal, verified_correct: verifiedCorrect, org: orgId }, 201);
    }

    // ---- GET /api/runs — leaderboard (paginated; org key scopes to that org) ----
    if (url.pathname === '/api/runs' && req.method === 'GET') {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
      const offset = Math.max(parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0);
      const orgId = await orgFromRequest(req, env);
      // public view shows only anonymous submissions; org keys see their own runs
      const stmt = orgId
        ? env.DB.prepare('SELECT id, provider, model, total, correct, by_type, duration_ms, created_at, verified_total, verified_correct FROM runs WHERE org_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').bind(orgId, limit, offset)
        : env.DB.prepare('SELECT id, provider, model, total, correct, by_type, duration_ms, created_at, verified_total, verified_correct FROM runs WHERE org_id IS NULL ORDER BY created_at DESC LIMIT ? OFFSET ?').bind(limit, offset);
      const { results } = await stmt.all();
      return json({ runs: results, limit, offset, org: orgId });
    }

    // ---- GET /api/config — public client config (Turnstile site key when set) ----
    if (url.pathname === '/api/config' && req.method === 'GET') {
      return json({ turnstile_site_key: env.TURNSTILE_SITE_KEY || null });
    }

    // ---- POST /api/orgs — create an org (Turnstile-gated), returns key + admin code ONCE ----
    if (url.pathname === '/api/orgs' && req.method === 'POST') {
      if (rateLimited(`orgs:${clientIp(req)}`, 5, 3_600_000)) {
        return json({ error: 'org creation rate limit reached — try later' }, 429);
      }
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const name = String(body.name ?? '').trim().slice(0, 80);
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 120);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'valid email required' }, 400);
      if (name.length < 2) return json({ error: 'org name required (2-80 chars)' }, 400);
      if (!(await turnstileOk(String(body.turnstile_token ?? ''), clientIp(req), env))) {
        return json({ error: 'human verification failed' }, 403);
      }
      const id = crypto.randomUUID();
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'org';
      const adminCode = newAdminCode();
      const apiKey = newApiKey();
      const now = new Date().toISOString();
      try {
        await env.DB.batch([
          env.DB.prepare('INSERT INTO orgs (id, name, slug, owner_email, admin_code_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(id, name, slug, email, await sha256hex(adminCode), now),
          env.DB.prepare('INSERT INTO org_memberships (org_id, email, role, created_at) VALUES (?, ?, ?, ?)')
            .bind(id, email, 'owner', now),
          env.DB.prepare('INSERT INTO org_keys (id, org_id, key_hash, key_prefix, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), id, await sha256hex(apiKey), apiKey.slice(0, 12), 'default', now),
        ]);
      } catch (e: any) {
        if (/UNIQUE/.test(String(e?.message))) return json({ error: 'org name already taken' }, 409);
        throw e;
      }
      // plaintext key + admin code are returned exactly once — never stored
      return json({ ok: true, org_id: id, org_name: name, api_key: apiKey, admin_code: adminCode }, 201);
    }

    // ---- POST /api/orgs/:id/keys — mint another API key (admin code required) ----
    const keyMint = url.pathname.match(/^\/api\/orgs\/([0-9a-f-]{36})\/keys$/);
    if (keyMint && req.method === 'POST') {
      if (rateLimited(`orgkeys:${clientIp(req)}`, 20, 3_600_000)) {
        return json({ error: 'rate limit reached — try later' }, 429);
      }
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const org = await env.DB.prepare('SELECT id FROM orgs WHERE id = ? AND admin_code_hash = ?')
        .bind(keyMint[1], await sha256hex(String(body.admin_code ?? ''))).first();
      if (!org) return json({ error: 'invalid org id or admin code' }, 403);
      const apiKey = newApiKey();
      await env.DB.prepare('INSERT INTO org_keys (id, org_id, key_hash, key_prefix, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), keyMint[1], await sha256hex(apiKey), apiKey.slice(0, 12), String(body.name ?? 'key').slice(0, 40), new Date().toISOString()).run();
      return json({ ok: true, api_key: apiKey }, 201);
    }

    // ---- DELETE /api/orgs/:id/keys/:keyId — revoke (admin code required) ----
    const keyRevoke = url.pathname.match(/^\/api\/orgs\/([0-9a-f-]{36})\/keys\/([0-9a-f-]{36})$/);
    if (keyRevoke && req.method === 'DELETE') {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const org = await env.DB.prepare('SELECT id FROM orgs WHERE id = ? AND admin_code_hash = ?')
        .bind(keyRevoke[1], await sha256hex(String(body.admin_code ?? ''))).first();
      if (!org) return json({ error: 'invalid org id or admin code' }, 403);
      await env.DB.prepare('UPDATE org_keys SET revoked = 1 WHERE id = ? AND org_id = ?')
        .bind(keyRevoke[2], keyRevoke[1]).run();
      return json({ ok: true });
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
