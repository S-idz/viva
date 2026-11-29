import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { createSession, getSession, saveState, addTurn, getTurns, pruneSessions } from './db.js';
import { addMetric, metricStats } from './stats.js';
import { transcribe, speak, sttProvider, hasSarvam } from './speech.js';
import { judge, debriefLine, judgeProvider } from './examiner.js';
import { newState, step, currentQuestion, examinerLine, report, validateChapter } from './viva.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Content is validated at boot: a broken concept graph stops the server instead of failing mid-viva.
// A Map, not an object, so ids like "__proto__" or "toString" can never resolve to a chapter.
const CHAPTERS = new Map();
for (const f of readdirSync(join(root, 'content')).filter((name) => name.endsWith('.json'))) {
  const chapter = JSON.parse(readFileSync(join(root, 'content', f), 'utf8'));
  validateChapter(chapter);
  if (CHAPTERS.has(chapter.id)) throw new Error(`content/${f}: duplicate chapter id "${chapter.id}"`);
  CHAPTERS.set(chapter.id, chapter);
}

const MAX_UPLOAD = 2 * 1024 * 1024; // 28 s of opus is ~100 KB; 2 MiB is generous
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 30);
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, bodyLimit: MAX_UPLOAD });
await app.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1 } });
await app.register(fastifyStatic, { root: join(root, 'public') });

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

// One turn at a time per session: a double tap or a client retry gets 409 instead of racing the
// read-judge-write cycle and silently losing an answer.
const inFlight = new Set();

app.get('/api/health', async () => ({
  ok: true,
  keys: { stt: sttProvider(), judge: judgeProvider(), tts: hasSarvam() ? 'sarvam' : 'device' },
  chapters: [...CHAPTERS.values()].map((c) => ({ id: c.id, title: c.title })),
}));

async function voice(text) {
  try {
    return await speak(text);
  } catch (err) {
    app.log.warn({ err: err.message }, 'tts failed; caption only');
    return null;
  }
}

app.post('/api/session', async (req, reply) => {
  const requested = req.body?.chapter ?? 'photosynthesis';
  const chapter = typeof requested === 'string' ? CHAPTERS.get(requested) : undefined;
  if (!chapter) return reply.code(404).send({ error: 'unknown chapter' });
  const id = randomUUID();
  const state = newState(chapter);
  createSession(id, chapter.id, state);
  addTurn(id, 'examiner', chapter.opening, state.cur.id);
  return { id, say: chapter.opening, audio: await voice(chapter.opening), node: state.cur };
});

// One turn: an audio clip (multipart "file") or, in demo mode, a typed "text" field.
app.post('/api/turn', async (req, reply) => {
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

  const node = chapter.nodes.find((n) => n.id === state.cur.id);
  const question = currentQuestion(chapter, state);
  const recent = getTurns(session.id).slice(-2); // the judge reads only the last two turns
  addTurn(session.id, 'student', text, node.id, stt && { language: stt.language, confidence: stt.confidence });

  // judge() never throws: on timeout (JUDGE_TIMEOUT_MS) or provider error it returns the keyword
  // fallback with source 'fallback' and a fallback_reason, which is logged below.
  const t1 = performance.now();
  const judgement = await judge({ chapter, node, phase: state.cur.phase, question, transcript: text, recent });
  ms.judge = Math.round(performance.now() - t1);

  const result = step(chapter, state, judgement);
  let say;
  let rep = null;
  if (result.kind === 'finish') {
    rep = report(chapter, state);
    say = await debriefLine(chapter, rep);
  } else {
    say = examinerLine(chapter, state, result, judgement);
  }
  saveState(session.id, state, state.done);
  addTurn(session.id, 'examiner', say, state.cur.id, {
    assessment: judgement.assessment,
    words: judgement.words_score,
    evidence: judgement.evidence,
    source: judgement.source,
    fallback_reason: judgement.fallback_reason,
    kind: result.kind,
  });

  const t2 = performance.now();
  const audioOut = await voice(say);
  ms.tts = Math.round(performance.now() - t2);
  ms.total = Math.round(performance.now() - t0);
  req.log.info(
    { ms, kind: result.kind, assessment: judgement.assessment, source: judgement.source, fallback_reason: judgement.fallback_reason, usage: judgement.usage },
    'turn',
  );
  for (const [k, v] of Object.entries(ms)) {
    if (k === 'tts' && !audioOut) continue; // the phone speaks; nothing measured server-side
    addMetric(session.id, `server_${k}`, v);
  }

  return {
    transcript: text,
    say,
    audio: audioOut,
    done: state.done,
    node: state.cur,
    judged: { assessment: judgement.assessment, source: judgement.source },
    report: rep,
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

app.get('/api/session/:id', async (req, reply) => {
  const s = getSession(req.params.id);
  if (!s) return reply.code(404).send({ error: 'session not found' });
  const chapter = CHAPTERS.get(s.chapter);
  if (!chapter) return reply.code(410).send({ error: 'chapter no longer available' });
  return { id: s.id, done: s.state.done, report: report(chapter, s.state), turns: getTurns(s.id) };
});

const port = Number(process.env.PORT || 3000);
await app.listen({ port, host: '0.0.0.0' });
