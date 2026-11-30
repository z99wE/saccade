// imagInativ Worker — leaderboard API + free Workers AI baseline row.
// Frontier-model evals run IN THE USER'S BROWSER with their own key (BYOK):
// keys never touch our servers. The Worker only stores/aggregates results.
//
// Security posture (free-tier honest):
// - Strict allowlist validation on every input; no dynamic SQL (all prepared).
// - Best-effort in-memory rate limiting per isolate (real production would use
//   Durable Objects / Turnstile — documented in README).
// - Static security headers via public/_headers (CSP, nosniff, DENY framing).

import { verifyPng } from '../engine/verimask.mjs';

interface Env {
  DB: D1Database;
  AI: Ai;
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
function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // ---- POST /api/runs — store a completed eval run ----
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
      // allowlisted providers only; model is a bounded printable string
      const PROVIDERS = new Set(['OpenAI', 'Anthropic', 'Gemini', 'Workers AI (free baseline)']);
      const provider = String(body.provider ?? '').slice(0, 40);
      const model = String(body.model ?? '')
        .replace(/[^\w.\-/:@ ]/g, '')
        .slice(0, 80);
      const total = Number(body.total);
      const correct = Number(body.correct);
      const duration = Number(body.duration_ms);
      const byTypeObj = typeof body.by_type === 'object' && body.by_type !== null ? body.by_type : {};
      // re-validate by_type defensively instead of trusting the client blob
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
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO runs (id, provider, model, total, correct, by_type, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(id, provider, model, total, correct, JSON.stringify(byType), Number.isFinite(duration) ? Math.min(duration, 3_600_000) : null, new Date().toISOString())
        .run();
      return json({ ok: true, id }, 201);
    }

    // ---- GET /api/runs — leaderboard (paginated) ----
    if (url.pathname === '/api/runs' && req.method === 'GET') {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
      const offset = Math.max(parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 0);
      const { results } = await env.DB.prepare(
        'SELECT id, provider, model, total, correct, by_type, duration_ms, created_at FROM runs ORDER BY created_at DESC LIMIT ? OFFSET ?'
      )
        .bind(limit, offset)
        .all();
      return json({ runs: results, limit, offset });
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
      const bytes = Array.from(atob(b64), (c) => c.charCodeAt(0));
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
