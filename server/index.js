import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { db, createSession, getSession, saveState, addTurn, getTurns, pruneSessions } from './db.js';
import { addMetric, metricStats } from './stats.js';
import { transcribe, speak, sttProvider, ttsProvider } from './speech.js';
import { judge, debriefLine, judgeProvider } from './examiner.js';
import { MAX_ANSWERS, newState, step, currentQuestion, examinerLine, report, validateChapter, conceptName, questionLangs, chapterTitles } from './viva.js';
import { loc, pickLang, forSpeech } from './i18n.js';
import { aiEnabled, aiJudge, aiCall, asUser, setSession, clearSession, aiBreaker } from './ai.js';
import { loadBank, toCandidate, text as bankLoc } from './misconceptions.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Content is validated at boot: a broken concept graph stops the server instead of failing mid-viva.
// A Map, not an object, so ids like "__proto__" or "toString" can never resolve to a chapter.
const CHAPTERS = new Map();
for (const f of readdirSync(join(root, 'content')).filter((name) => name.endsWith('.json'))) {
  const chapter = JSON.parse(readFileSync(join(root, 'content', f), 'utf8'));
  validateChapter(chapter);
  chapter.bank = loadBank(root, chapter); // empty when the chapter has no bank: no diagnosis, same viva
  if (CHAPTERS.has(chapter.id)) throw new Error(`content/${f}: duplicate chapter id "${chapter.id}"`);
  CHAPTERS.set(chapter.id, chapter);
}

const MAX_UPLOAD = 2 * 1024 * 1024; // 28 s of opus is ~100 KB; 2 MiB is generous
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 30);
// A request id from the caller (a proxy or the phone) is kept when it is safe to log; else a new one.
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const AUDIO_TYPES = /^(audio\/(webm|ogg|mp4|m4a|x-m4a|aac|mpeg|mp3|wav|x-wav|wave|flac)|video\/(webm|mp4))(;|$)/i;

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  bodyLimit: MAX_UPLOAD,
  requestTimeout: 60_000, // a turn is at most ~25 s (STT 20 s + judge 4 s); anything longer is a stuck client
  // Every log line of a request carries reqId; it is echoed as x-request-id and sent to the AI service.
  genReqId: (req) => {
    const id = req.headers['x-request-id'];
    return typeof id === 'string' && REQUEST_ID.test(id) ? id : randomUUID();
  },
  // Behind cloudflared / Fly / Railway the client IP is in X-Forwarded-For. Off by default so a
  // direct deployment cannot be fooled by a spoofed header.
  trustProxy: process.env.TRUST_PROXY === '1',
});
await app.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1, fields: 4 } });
await app.register(fastifyStatic, { root: join(root, 'public') });

// Security headers. The page has no inline script; audio arrives as data: (server TTS) or blob: (silent unlock).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');
app.addHook('onSend', async (req, reply, payload) => {
  reply.header('x-request-id', req.id);
  reply.header('content-security-policy', CSP);
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'no-referrer');
  reply.header('permissions-policy', 'microphone=(self), camera=(), geolocation=()');
  reply.header('cross-origin-opener-policy', 'same-origin');
  if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  return payload;
});

// Per-IP fixed-window limits that protect the free Groq quota on a public link. Sized for a classroom
// behind one NAT IP: 30 students each send a turn every 20-30 s (~90/min) and start one session each.
// Set either to 0 to disable.
const LIMITS = {
  session: { max: Number(process.env.RATE_LIMIT_SESSIONS_PER_10MIN ?? 60), windowMs: 10 * 60_000 },
  turn: { max: Number(process.env.RATE_LIMIT_TURNS_PER_MIN ?? 120), windowMs: 60_000 },
};
const hits = new Map(); // `${bucket}:${ip}` -> { count, resetAt }
function limited(bucket, ip) {
  const { max, windowMs } = LIMITS[bucket];
  if (!max) return 0;
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return 0;
  }
  h.count += 1;
  return h.count > max ? Math.ceil((h.resetAt - now) / 1000) : 0;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (h.resetAt <= now) hits.delete(k);
}, 60_000).unref();
const rateLimit = (bucket) => async (req, reply) => {
  const retry = limited(bucket, req.ip);
  if (retry) return reply.code(429).header('retry-after', retry).send({ error: 'Too many requests. Thoda ruk ke try karo.' });
};

// 4xx keep their message (the client can act on it); 5xx never echo internals such as SQL or provider errors.
app.setErrorHandler((err, req, reply) => {
  const status = err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
  if (status >= 500) {
    req.log.error({ err }, 'unhandled error');
    return reply.code(status).send({ error: 'Something went wrong. Please try again.' });
  }
  return reply.code(status).send({ error: err.message });
});

// Transcripts are kept for RETENTION_DAYS, then deleted with their turns and metrics.
function prune() {
  try {
    const removed = pruneSessions(Date.now() - RETENTION_DAYS * 86_400_000);
    if (removed) app.log.info({ removed, days: RETENTION_DAYS }, 'pruned old sessions');
  } catch (err) {
    app.log.error({ err: err.message }, 'prune failed');
  }
}
prune();
setInterval(prune, 86_400_000).unref();

// Readable name of the current concept, shown as progress on the phone.
// Screen text is always English; only what the examiner says follows the chosen language. So names and
// the report sent for display are English, while the spoken lines (say, debrief) stay in state.lang.
const nodeName = (chapter, state) => conceptName(chapter, state.cur.id, 'en');
const screenReport = (chapter, state) => report(chapter, { ...state, lang: 'en' });

// One turn at a time per session: a double tap or a client retry gets 409 instead of racing the
// read-judge-write cycle and silently losing an answer.
const inFlight = new Set();

aiBreaker.onChange = (from, to) => app.log.warn({ from, to }, 'ai service circuit breaker');

// logLevel 'warn': the container healthcheck calls this every 15 s and would otherwise flood the log.
app.get('/api/health', { logLevel: 'warn' }, async () => ({
  ok: true,
  keys: { stt: sttProvider(), judge: judgeProvider(), tts: ttsProvider() },
  // langs: languages the questions exist in (others fall back to English); titles: per language.
  chapters: [...CHAPTERS.values()].map((c) => ({
    id: c.id, title: c.title, title_hi: c.hi?.title ?? c.title, titles: chapterTitles(c), langs: questionLangs(c),
    diagnosis: c.bank.size > 0, concepts: c.nodes.length,
  })),
}));

async function voice(text, lang) {
  try {
    return await speak(forSpeech(text, lang), lang);
  } catch (err) {
    app.log.warn({ err: err.message }, 'tts failed; caption only');
    return null;
  }
}

app.post('/api/session', { preHandler: rateLimit('session') }, async (req, reply) => {
  const requested = req.body?.chapter ?? 'photosynthesis';
  const chapter = typeof requested === 'string' ? CHAPTERS.get(requested) : undefined;
  if (!chapter) return reply.code(404).send({ error: 'unknown chapter' });
  const id = randomUUID();
  const state = newState(chapter, pickLang(req.body?.lang));
  const opening = loc(chapter, 'opening', state.lang);
  createSession(id, chapter.id, state);
  addTurn(id, 'examiner', opening, state.cur.id);
  return { id, chapter: chapter.id, lang: state.lang, say: opening, audio: await voice(opening, state.lang), node: state.cur, nodeName: nodeName(chapter, state), progress: progressOf(state, chapter) };
});

// How far the viva is: answers counted so far out of MAX_ANSWERS (a viva can end sooner, when the route runs out).
// The bar's end is the chapter's likely length (two questions per concept, capped at MAX_ANSWERS), so it
// does not sit at half when a short chapter finishes.
const progressOf = (state, chapter) => ({ answers: state.answers, max: Math.min(MAX_ANSWERS, 2 * (chapter?.nodes.length || 9)), done: state.done });

// One turn: an audio clip (multipart "file") or, in demo mode, a typed "text" field.
app.post('/api/turn', { preHandler: rateLimit('turn') }, async (req, reply) => {
  const t0 = performance.now();
  const ms = {};
  let sessionId, text, audio;

  if (req.isMultipart()) {
    for await (const part of req.parts()) {
      if (part.type === 'file') audio = { buf: await part.toBuffer(), mime: part.mimetype, name: part.filename };
      else if (part.fieldname === 'session') sessionId = part.value;
      else if (part.fieldname === 'text') text = part.value;
    }
  } else {
    ({ session: sessionId, text } = req.body || {});
  }

  if (text !== undefined && typeof text !== 'string') return reply.code(400).send({ error: 'text must be a string' });
  if (audio && !AUDIO_TYPES.test(audio.mime || '')) return reply.code(415).send({ error: 'unsupported audio type' });
  if (audio && audio.buf.length === 0) return reply.code(400).send({ error: 'empty audio' });
  if (inFlight.has(sessionId)) return reply.code(409).send({ error: 'turn in progress' });
  const session = getSession(sessionId); // null for non-string ids
  // From here to inFlight.add() is synchronous, so two requests cannot both pass the check.
  if (!session) return reply.code(404).send({ error: 'session not found' });
  if (session.state.done) return reply.code(409).send({ error: 'viva already finished' });

  inFlight.add(session.id);
  try {
    return await runTurn(req, reply, session, { text, audio, t0, ms });
  } finally {
    inFlight.delete(session.id);
  }
});

// What the judge marks this answer against. Normally the current concept, with its misconception
// candidates. During a probe, the probe's own answer key, so "solid" means the wrong idea is gone.
function judgeTarget(chapter, state) {
  const probing = state.probe && chapter.bank.get(state.probe.id);
  if (probing) {
    const concept = chapter.nodes.find((n) => n.id === probing.concept);
    return {
      phase: 'apply',
      candidates: [toCandidate(probing)],
      node: {
        id: probing.concept,
        name: concept?.name ?? probing.concept,
        core: `${probing.right_answer} A student who believes "${probing.statement.en}" would instead say: ${probing.wrong_answer}`,
      },
    };
  }
  const node = chapter.nodes.find((n) => n.id === state.cur.id);
  return { node, phase: state.cur.phase, candidates: chapter.bank.pool(node.id) };
}

async function runTurn(req, reply, session, { text, audio, t0, ms }) {
  const chapter = CHAPTERS.get(session.chapter);
  const state = session.state;

  let stt = null;
  if (audio) {
    if (!sttProvider()) return reply.code(503).send({ error: 'No speech-to-text key set (GROQ_API_KEY or SARVAM_API_KEY)' });
    try {
      stt = await transcribe(audio.buf, audio.mime, audio.name);
    } catch (err) {
      req.log.error({ err: err.message }, 'stt failed');
      return reply.code(502).send({ error: 'Speech recognition failed. Try again.' });
    }
    text = stt.transcript;
    ms.stt = Math.round(performance.now() - t0);
  }
  text = (text || '').trim().slice(0, 2000);

  const { node, phase, candidates } = judgeTarget(chapter, state);
  const question = currentQuestion(chapter, state);
  const recent = getTurns(session.id).slice(-2); // the judge reads only the last two turns
  addTurn(session.id, 'student', text, node.id, stt && { language: stt.language, confidence: stt.confidence });

  // judge() never throws: on timeout (JUDGE_TIMEOUT_MS) or provider error it returns the keyword
  // fallback with source 'fallback' and a fallback_reason, which is logged below.
  const t1 = performance.now();
  // The AI service's judge graph first (diagnosis + second opinion); the server's own judge if that fails
  // or its circuit breaker is open.
  const judgement =
    (text && (await aiJudge({ node, phase, question, transcript: text, recent, candidates }, { requestId: req.id }))) ||
    (await judge({ chapter, node, phase, question, transcript: text, recent }));
  ms.judge = Math.round(performance.now() - t1);

  const fromId = state.cur.id;
  const result = step(chapter, state, judgement);
  let say;
  let rep = null;
  if (result.kind === 'finish') {
    rep = report(chapter, state);
    say = await debriefLine(chapter, rep, state.lang);
  } else {
    say = examinerLine(chapter, state, result, judgement, text);
  }
  saveState(session.id, state, state.done);
  if (rep && aiEnabled()) {
    // Signed-in students get the viva saved to their history; RLS ties it to them. Failure is non-fatal.
    asUser(req, reply, '/vivas', {
      body: { chapter: chapter.id, lang: state.lang, concept_score: rep.concept, words_score: rep.words, stuck_concept: rep.stuck?.id ?? null, report: rep },
    }).catch((err) => req.log.warn({ err: err.message }, 'save viva failed'));
  }
  addTurn(session.id, 'examiner', say, state.cur.id, {
    assessment: judgement.assessment,
    words: judgement.words_score,
    evidence: judgement.evidence,
    source: judgement.source,
    uncertain: judgement.uncertain,
    uncertain_reason: judgement.uncertain_reason,
    misconception: judgement.misconception_id,
    confidence: judgement.confidence,
    quote: judgement.evidence_quote,
    fallback_reason: judgement.fallback_reason,
    kind: result.kind,
  });

  const t2 = performance.now();
  const audioOut = await voice(say, state.lang);
  ms.tts = Math.round(performance.now() - t2);
  ms.total = Math.round(performance.now() - t0);
  req.log.info(
    { ms, kind: result.kind, assessment: judgement.assessment, source: judgement.source, fallback_reason: judgement.fallback_reason, usage: judgement.usage, stt_dropped: stt?.dropped ?? undefined },
    'turn',
  );
  for (const [k, v] of Object.entries(ms)) {
    if (k === 'tts' && !audioOut) continue; // the phone speaks; nothing measured server-side
    addMetric(session.id, `server_${k}`, v);
  }

  const shown = rep && screenReport(chapter, state);
  return {
    transcript: text,
    say,
    audio: audioOut,
    done: state.done,
    node: state.cur,
    nodeName: nodeName(chapter, state),
    progress: progressOf(state, chapter), // answers so far out of the most a viva can take: the on-screen bar
    depth: state.cur ? state.depth[state.cur.id] ?? 0 : null, // for the on-screen path: deeper = went back to a basic
    // What the examiner just did, for the on-screen label: kind is the engine's move (next, readback,
    // redirect, diagnose, probe, finish); transition says how the concept changed (apply, descend, sibling).
    move: {
      kind: result.kind,
      transition: result.transition || null,
      from: conceptName(chapter, fromId, 'en'),
      stuck: shown?.stuck?.name ?? null,
    },
    judged: { assessment: judgement.assessment, source: judgement.source },
    report: shown,
    ms,
  };
}

// The phone reports mic release -> first examiner sound, the number a student actually feels.
app.post('/api/metric', async (req, reply) => {
  const { session, kind, ms } = req.body || {};
  const validMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 && ms < 60_000;
  if (kind !== 'phone_release_to_voice' || !validMs || !getSession(session)) {
    return reply.code(400).send({ error: 'bad metric' });
  }
  addMetric(session, kind, ms);
  return { ok: true };
});

app.get('/api/stats', async () => metricStats());

// ---------- Accounts, history and lessons (proxied to the AI service; on only when AI_URL is set) ----------

const fromAi = (reply, r) => reply.code(r.status).send(r.ok ? r.data : { error: r.data?.detail?.[0]?.msg || r.data?.detail || r.data?.error || 'request failed' });
const needAi = (reply) => reply.code(404).send({ error: 'accounts are not enabled on this server' });

app.post('/api/auth/:kind', { preHandler: rateLimit('session') }, async (req, reply) => {
  if (!aiEnabled()) return needAi(reply);
  const path = { signup: '/auth/teacher/signup', login: '/auth/teacher/login', join: '/auth/student/join' }[req.params.kind];
  if (!path) return reply.code(404).send({ error: 'unknown' });
  const r = await aiCall(path, { body: req.body || {}, requestId: req.id });
  if (!r.ok) return fromAi(reply, r);
  if (!r.data.access_token) return { ok: true, confirm: true }; // email confirmation is on: no session yet
  setSession(reply, r.data);
  return { ok: true, nickname: r.data.nickname };
});

app.post('/api/auth/logout', async (req, reply) => {
  clearSession(reply);
  return { ok: true };
});

app.get('/api/me', async (req, reply) => {
  if (!aiEnabled()) return { role: null, accounts: false };
  const r = await asUser(req, reply, '/me', { method: 'GET' });
  return r.ok ? { ...r.data, accounts: true } : { role: null, accounts: true };
});

app.post('/api/classes', async (req, reply) => (aiEnabled() ? fromAi(reply, await asUser(req, reply, '/classes', { body: req.body || {} })) : needAi(reply)));
app.get('/api/vivas', async (req, reply) => (aiEnabled() ? fromAi(reply, await asUser(req, reply, '/vivas', { method: 'GET' })) : needAi(reply)));

// ---------- The teacher's class heatmap and one-tap labels ----------
// IDs are checked before they go into the AI service's URL path, so a crafted id cannot reach another
// endpoint. Access control itself is Row Level Security in Postgres (supabase/migrations).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bankText = (chapter, id, lang) => {
  const m = chapter.bank.get(id);
  return m ? { statement: bankLoc(m, 'statement', lang), concept_name: conceptName(chapter, m.concept, lang) } : null;
};

app.get('/api/classes/:id/heatmap', async (req, reply) => {
  if (!aiEnabled()) return needAi(reply);
  const chapter = CHAPTERS.get(req.query?.chapter);
  if (!UUID.test(req.params.id) || !chapter) return reply.code(404).send({ error: 'unknown class or chapter' });
  const lang = pickLang(req.query?.lang);
  const r = await asUser(req, reply, `/classes/${req.params.id}/heatmap?chapter=${chapter.id}`, { method: 'GET' });
  if (!r.ok) return fromAi(reply, r);
  return {
    ...r.data,
    // Ids the bank no longer lists (content edited since) are dropped rather than shown without text.
    rows: r.data.rows.flatMap((row) => {
      const txt = bankText(chapter, row.misconception_id, lang);
      return txt ? [{ ...row, ...txt }] : [];
    }),
  };
});

app.get('/api/classes/:id/diagnoses', async (req, reply) => {
  if (!aiEnabled()) return needAi(reply);
  const chapter = CHAPTERS.get(req.query?.chapter);
  const mid = req.query?.misconception;
  if (!UUID.test(req.params.id) || !chapter || (mid !== undefined && !(mid === 'novel' || chapter.bank.get(mid)))) {
    return reply.code(404).send({ error: 'unknown class, chapter or misconception' });
  }
  const qs = new URLSearchParams({ chapter: chapter.id, ...(mid ? { misconception: mid } : {}) });
  return fromAi(reply, await asUser(req, reply, `/classes/${req.params.id}/diagnoses?${qs}`, { method: 'GET' }));
});

app.put('/api/diagnoses/:id/label', async (req, reply) => {
  if (!aiEnabled()) return needAi(reply);
  if (!UUID.test(req.params.id)) return reply.code(404).send({ error: 'diagnosis not found' });
  return fromAi(reply, await asUser(req, reply, `/diagnoses/${req.params.id}/label`, { method: 'PUT', body: req.body || {} }));
});

app.post('/api/lesson', async (req, reply) => {
  if (!aiEnabled()) return needAi(reply);
  const chapter = typeof req.body?.chapter === 'string' ? CHAPTERS.get(req.body.chapter) : undefined;
  const node = chapter?.nodes.find((n) => n.id === req.body?.concept);
  if (!node) return reply.code(404).send({ error: 'unknown concept' });
  const lang = pickLang(req.body?.lang);
  const r = await asUser(req, reply, '/lesson', { body: { chapter: chapter.id, concept_id: node.id, concept_name: node.name, lang } });
  if (!r.ok) return fromAi(reply, r);
  return { ...r.data, audio: r.data.refused ? null : await voice(r.data.lesson, lang) };
});

// The session id is a capability (random UUID) for the report only. Transcripts are a child's own words,
// so they go to the operator alone: header x-admin-token must match ADMIN_TOKEN (unset = never served).
const isAdmin = (req) => {
  const want = process.env.ADMIN_TOKEN || '';
  const got = String(req.headers['x-admin-token'] || '');
  return want.length > 0 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
};

app.get('/api/session/:id', async (req, reply) => {
  const s = getSession(req.params.id);
  if (!s) return reply.code(404).send({ error: 'session not found' });
  const chapter = CHAPTERS.get(s.chapter);
  if (!chapter) return reply.code(410).send({ error: 'chapter no longer available' });
  const body = { id: s.id, done: s.state.done, report: screenReport(chapter, s.state) };
  return isAdmin(req) ? { ...body, turns: getTurns(s.id) } : body;
});

// Graceful shutdown: `docker compose down` sends SIGTERM. Finish in-flight turns, then close the DB,
// instead of being killed after the 10 s grace period with a half-written turn.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 8_000).unref();
    try {
      await app.close();
      db.close();
    } finally {
      clearTimeout(force);
      process.exit(0);
    }
  });
}

const port = Number(process.env.PORT || 3000);
await app.listen({ port, host: '0.0.0.0' });
