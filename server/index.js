import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { createSession, getSession, saveState, addTurn, getTurns } from './db.js';
import { addMetric, metricStats } from './stats.js';
import { transcribe, speak, sttProvider, hasSarvam } from './speech.js';
import { judge, debriefLine, judgeProvider } from './examiner.js';
import { newState, step, currentQuestion, examinerLine, report } from './viva.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHAPTERS = Object.fromEntries(
  readdirSync(join(root, 'content'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(root, 'content', f), 'utf8')))
    .map((c) => [c.id, c]),
);

const MAX_UPLOAD = 2 * 1024 * 1024; // 28 s of opus is ~100 KB; 2 MiB is generous
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, bodyLimit: MAX_UPLOAD });
await app.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1 } });
await app.register(fastifyStatic, { root: join(root, 'public') });

app.get('/api/health', async () => ({
  ok: true,
  keys: { stt: sttProvider(), judge: judgeProvider(), tts: hasSarvam() ? 'sarvam' : 'device' },
  chapters: Object.values(CHAPTERS).map((c) => ({ id: c.id, title: c.title })),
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
  const chapter = CHAPTERS[req.body?.chapter || 'photosynthesis'];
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

  const session = sessionId && getSession(sessionId);
  if (!session) return reply.code(404).send({ error: 'session not found' });
  if (session.state.done) return reply.code(409).send({ error: 'viva already finished' });
  const chapter = CHAPTERS[session.chapter];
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
  const recent = getTurns(session.id).slice(-4);
  addTurn(session.id, 'student', text, node.id, stt && { language: stt.language, confidence: stt.confidence });

  const t1 = performance.now();
  let judgement;
  try {
    judgement = await judge({ chapter, node, phase: state.cur.phase, question, transcript: text, recent });
  } catch (err) {
    req.log.error({ err: err.message }, 'judge failed');
    const say = 'Ek second, mujhe sochne do. Kya tum apna jawaab ek baar phir bol sakte ho?';
    return { transcript: text, say, audio: await voice(say), done: false, node: state.cur, ms };
  }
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
    kind: result.kind,
  });

  const t2 = performance.now();
  const audioOut = await voice(say);
  ms.tts = Math.round(performance.now() - t2);
  ms.total = Math.round(performance.now() - t0);
  req.log.info({ ms, kind: result.kind, assessment: judgement.assessment, usage: judgement.usage }, 'turn');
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
});

// The phone reports mic release -> first examiner sound, the number a student actually feels.
app.post('/api/metric', async (req, reply) => {
  const { session, kind, ms } = req.body || {};
  if (!getSession(session) || kind !== 'phone_release_to_voice' || !(ms > 0 && ms < 60_000)) {
    return reply.code(400).send({ error: 'bad metric' });
  }
  addMetric(session, kind, ms);
  return { ok: true };
});

app.get('/api/stats', async () => metricStats());

app.get('/api/session/:id', async (req, reply) => {
  const s = getSession(req.params.id);
  if (!s) return reply.code(404).send({ error: 'session not found' });
  const chapter = CHAPTERS[s.chapter];
  return { id: s.id, done: s.state.done, report: report(chapter, s.state), turns: getTurns(s.id) };
});

const port = Number(process.env.PORT || 3000);
await app.listen({ port, host: '0.0.0.0' });
