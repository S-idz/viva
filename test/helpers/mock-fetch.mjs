// Preloaded into a spawned server with `node --import`, so provider calls (Groq, Sarvam) never touch the
// network. Configured by env:
//   MOCK_FETCH_FILE  JSON: { "routes": [{ "match": "<url substring>", "responses": [{ "status": 200, "json": {...} } | { "status": 500, "text": "..." }] }] }
//                    Any response may add "delay": ms, to stand in for real provider latency.
//                    Responses are used in order; the last one repeats. Unmatched URLs fail like a dead network.
//   MOCK_FETCH_LOG   file that gets one JSON line per call: { url, method, headers, form }
import { readFileSync, appendFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(process.env.MOCK_FETCH_FILE, 'utf8'));
const counters = new Map();

globalThis.fetch = async function mockFetch(input, init = {}) {
  const url = String(input?.url ?? input);
  const headers = Object.fromEntries(new Headers(init.headers || {}));
  let form = null;
  if (init.body instanceof FormData) {
    form = {};
    for (const [k, v] of init.body) form[k] = typeof v === 'string' ? v : { blob: v.size, type: v.type, name: v.name };
  } else if (typeof init.body === 'string') {
    try { form = JSON.parse(init.body); } catch { form = init.body; }
  }
  if (process.env.MOCK_FETCH_LOG) appendFileSync(process.env.MOCK_FETCH_LOG, JSON.stringify({ url, method: init.method || 'GET', headers, form }) + '\n');

  const i = config.routes.findIndex((r) => url.includes(r.match));
  if (i < 0) throw new TypeError(`fetch failed (mock: no route for ${url})`);
  const route = config.routes[i];
  const n = counters.get(i) ?? 0;
  counters.set(i, n + 1);
  const r = route.responses[Math.min(n, route.responses.length - 1)];
  if (r.delay) await new Promise((ok) => setTimeout(ok, r.delay));
  const body = 'json' in r ? JSON.stringify(r.json) : (r.text ?? '');
  return new Response(body, { status: r.status ?? 200, headers: { 'content-type': 'json' in r ? 'application/json' : 'text/plain' } });
};
