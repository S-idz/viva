// Client for the Python AI service (ai/). Off unless AI_URL is set, so the standalone app, the demo mode
// and the Node tests are unchanged without it. Auth tokens from Supabase live in httpOnly cookies;
// the browser never sees them.
import { createBreaker } from './breaker.js';

const AI_URL = () => process.env.AI_URL?.replace(/\/$/, '');
export const aiEnabled = () => Boolean(AI_URL());
const SECURE = process.env.NODE_ENV === 'production';
const DOWN = { error: 'The AI service is not responding. Please try again in a minute.' };

// While the AI service is down or asleep, calls are refused at once (a turn uses the server's own judge)
// instead of each one waiting for its timeout. Only "no answer" counts against it (connection refused,
// timeout): any HTTP status, 5xx included, means the service is up and answered quickly. A background
// GET /health decides when to let calls through again.
export const aiBreaker = createBreaker({
  failures: Number(process.env.AI_BREAKER_FAILURES) || 3,
  cooldownMs: Number(process.env.AI_BREAKER_COOLDOWN_MS) || 30_000,
  probe: async () => (await fetchAi('/health', { method: 'GET', timeoutMs: 5_000 })).ok,
});

// `requestId` is the Node request's id (Fastify req.id), sent as x-request-id so one turn can be followed
// through both services' logs.
export async function aiCall(path, { method = 'POST', body, token, timeoutMs = 20_000, requestId } = {}) {
  if (!aiBreaker.allow()) return { status: 503, ok: false, data: DOWN, breaker: 'open' };
  let res;
  try {
    res = await fetchAi(path, { method, body, token, timeoutMs, requestId });
  } catch {
    // Down, asleep (free hosting) or too slow: a clear 503, never an unhandled 500.
    aiBreaker.failure();
    return { status: 503, ok: false, data: DOWN };
  }
  aiBreaker.success();
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function fetchAi(path, { method, body, token, timeoutMs, requestId }) {
  return fetch(`${AI_URL()}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(process.env.INTERNAL_TOKEN ? { 'x-internal-token': process.env.INTERNAL_TOKEN } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(requestId ? { 'x-request-id': requestId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

// Judge and diagnose through the AI service's graph. `candidates` are the misconception-bank entries
// the answer may show (server/misconceptions.js). Returns a judgement in the Node shape, or null so the
// caller uses its own judge (keyword fallback) instead.
export async function aiJudge({ node, phase, question, transcript, recent, candidates = [] }, { requestId } = {}) {
  if (!aiEnabled()) return null;
  try {
    const { ok, data } = await aiCall('/judge', {
      body: {
        concept: { id: node.id, name: node.name, core: node.core },
        phase,
        question,
        transcript,
        recent: recent.map((t) => ({ role: t.role, text: t.text })),
        candidates,
      },
      timeoutMs: 12_000,
      requestId,
    });
    if (!ok || !data.verdict) return null;
    return { ...data.verdict, source: `ai:${data.source}`, uncertain: data.uncertain, uncertain_reason: data.reason ?? null };
  } catch {
    return null;
  }
}

// ---------- Cookies ----------

export function readCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    // A malformed value (bad %-encoding) is skipped: decodeURIComponent would throw and turn every
    // request carrying that cookie into a 500 until the browser drops it.
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* skip this cookie */
    }
  }
  return out;
}

function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SECURE ? '; Secure' : ''}`;
}

export function setSession(reply, s) {
  reply.header('set-cookie', [cookie('sb_at', s.access_token, s.expires_in || 3600), cookie('sb_rt', s.refresh_token, 60 * 60 * 24 * 30)]);
}

export function clearSession(reply) {
  reply.header('set-cookie', [cookie('sb_at', '', 0), cookie('sb_rt', '', 0)]);
}

// Call the AI service as the signed-in user; on an expired access token, refresh once and retry.
// Every call carries this request's id.
export async function asUser(req, reply, path, opts = {}) {
  const c = readCookies(req);
  if (!c.sb_at && !c.sb_rt) return { status: 401, data: { error: 'sign in first' } };
  const call = (p, o) => aiCall(p, { ...o, requestId: req.id });
  let r = c.sb_at ? await call(path, { ...opts, token: c.sb_at }) : { status: 401 };
  if (r.status === 401 && c.sb_rt) {
    const fresh = await call('/auth/refresh', { body: { refresh_token: c.sb_rt } });
    // The service being down is not an expired session: keep the cookies and report the outage.
    if (fresh.status >= 500) return fresh;
    if (!fresh.ok) {
      clearSession(reply);
      return { status: 401, data: { error: 'session expired; sign in again' } };
    }
    setSession(reply, fresh.data);
    r = await call(path, { ...opts, token: fresh.data.access_token });
  }
  return r;
}
