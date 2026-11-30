// imagInativ Worker — leaderboard API + free Workers AI baseline row.
// Frontier-model evals run IN THE USER'S BROWSER with their own key (BYOK):
// keys never touch our servers. The Worker only stores/aggregates results.

interface Env {
  DB: D1Database;
  AI: Ai;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // ---- POST /api/runs — store a completed eval run ----
    if (url.pathname === '/api/runs' && req.method === 'POST') {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const provider = String(body.provider ?? '').slice(0, 40);
      const model = String(body.model ?? '').slice(0, 80);
      const total = Number(body.total);
      const correct = Number(body.correct);
      const byType = typeof body.by_type === 'object' && body.by_type !== null ? JSON.stringify(body.by_type) : '{}';
      const duration = Number(body.duration_ms) || null;
      if (!provider || !model || !Number.isFinite(total) || total <= 0 || total > 1000 ||
          !Number.isFinite(correct) || correct < 0 || correct > total) {
        return json({ error: 'invalid run payload' }, 400);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO runs (id, provider, model, total, correct, by_type, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(id, provider, model, total, correct, byType, duration, new Date().toISOString())
        .run();
      return json({ ok: true, id }, 201);
    }

    // ---- GET /api/runs — leaderboard ----
    if (url.pathname === '/api/runs' && req.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT id, provider, model, total, correct, by_type, duration_ms, created_at FROM runs ORDER BY created_at DESC LIMIT 50'
      ).all();
      return json({ runs: results });
    }

    // ---- POST /api/baseline — free Workers AI vision model (no key needed) ----
    if (url.pathname === '/api/baseline' && req.method === 'POST') {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid json' }, 400);
      }
      const question = String(body.question ?? '').slice(0, 2000);
      const image = String(body.image ?? '');
      const b64 = image.includes(',') ? image.split(',')[1] : image;
      if (!question || !b64 || b64.length > 4_000_000) {
        return json({ error: 'image and question required (max ~3MB image)' }, 400);
      }
      const bytes = Array.from(atob(b64), (c) => c.charCodeAt(0));
      const out: any = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
        prompt: question,
        image: bytes,
        max_tokens: 32,
      });
      const text = typeof out === 'string' ? out : (out?.description ?? out?.result?.description ?? JSON.stringify(out));
      return json({ text });
    }

    return json({ error: 'not found' }, 404);
  },
};
