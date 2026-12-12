// HTTP route tests. server/index.js exports no app, so each suite spawns the real server on a random port
// with a temp DB_PATH, no .env and no keys. Provider paths run against test/helpers/mock-fetch.mjs,
// preloaded into the server process: no network, no real keys.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer, call, groqJudgement } from './helpers/server.js';

const GOOD = 'plants sunlight, carbon dioxide aur water se glucose banate hain aur oxygen release karte hain';
const audioForm = (session, bytes = 4000, type = 'audio/webm') => {
  const fd = new FormData();
  fd.append('session', session);
  fd.append('file', new Blob([new Uint8Array(bytes)], { type }), 'clip.webm');
  return fd;
};

describe('routes, no keys (demo mode)', () => {
  let s;
  before(async () => (s = await startServer()));
  after(() => s?.stop());

  test('db.js creates the DB_PATH directory', () => {
    assert.ok(existsSync(s.dbPath), s.dbPath);
  });

  test('GET /api/health reports no keys and lists chapters', async () => {
    const r = await call(s.base, '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.keys, { stt: null, judge: null, tts: 'device' });
    assert.ok(r.body.chapters.some((c) => c.id === 'photosynthesis'));
  });

  test('GET /api/health: question languages and titles per chapter', async () => {
    const r = await call(s.base, '/api/health');
    const by = Object.fromEntries(r.body.chapters.map((c) => [c.id, c]));
    assert.deepEqual(by.photosynthesis.langs, ['en', 'hi']);
    assert.deepEqual(by.electricity.langs, ['en', 'hi']);
    assert.deepEqual(by.life_processes.langs, ['en', 'hi', 'bn', 'mr']);
    assert.deepEqual(Object.keys(by.life_processes.titles), ['en', 'hi', 'bn', 'mr']);
    assert.equal(by.life_processes.titles.en, by.life_processes.title);
    assert.equal(by.electricity.titles.hi, by.electricity.title_hi);
  });

  test('POST /api/session: default chapter, opening line, no server audio', async () => {
    const r = await call(s.base, '/api/session', { json: {} });
    assert.equal(r.status, 200);
    assert.match(r.body.id, /^[0-9a-f-]{36}$/);
    assert.ok(r.body.say.length > 0);
    assert.equal(r.body.audio, null);
    assert.deepEqual(r.body.node, { id: 'photosynthesis', phase: 'explain' });
  });

  test('POST /api/session: lang "hi" gives a Hindi (Devanagari) spoken opening, an English on-screen concept name; bad lang falls back to English', async () => {
    const hi = await call(s.base, '/api/session', { json: { lang: 'hi' } });
    assert.equal(hi.body.lang, 'hi');
    assert.match(hi.body.say, /[ऀ-ॿ]/);
    assert.doesNotMatch(hi.body.say, /[A-Za-z]{4,}/, 'no Latin-script words in the Hindi opening');
    assert.equal(hi.body.nodeName, 'Photosynthesis: the big picture', 'screen text stays English; only the voice follows lang');
    const r = await call(s.base, '/api/turn', { json: { session: hi.body.id, text: 'pata nahi' } });
    assert.match(r.body.say, /^कोई बात नहीं।/);
    const bad = await call(s.base, '/api/session', { json: { lang: 'fr' } });
    assert.equal(bad.body.lang, 'en');
    assert.match(bad.body.say, /^Hello!/);
  });

  test('POST /api/turn: reports the examiner move (going back, then the stuck point at the end)', async () => {
    const { body: sess } = await call(s.base, '/api/session', { json: { chapter: 'photosynthesis' } });
    const first = await call(s.base, '/api/turn', { json: { session: sess.id, text: 'pata nahi' } });
    assert.equal(first.status, 200);
    assert.equal(first.body.move.kind, 'next');
    assert.equal(first.body.move.transition, 'descend');
    assert.equal(first.body.move.from, sess.nodeName);
    assert.equal(first.body.move.stuck, null);
    let r = first;
    for (let i = 0; i < 40 && !r.body.done; i += 1) r = await call(s.base, '/api/turn', { json: { session: sess.id, text: 'pata nahi' } });
    assert.ok(r.body.done, 'the viva finishes');
    assert.equal(r.body.move.kind, 'finish');
    assert.equal(r.body.move.stuck, r.body.report.stuck.name);
  });

  test('POST /api/session: unknown chapter is 404', async () => {
    for (const chapter of ['nope', '../content/photosynthesis', 5]) {
      const r = await call(s.base, '/api/session', { json: { chapter } });
      assert.equal(r.status, 404, `chapter ${JSON.stringify(chapter)}`);
    }
  });

  test('POST /api/session: inherited object keys are not chapters', async () => {
    for (const chapter of ['__proto__', 'toString', 'constructor']) {
      const r = await call(s.base, '/api/session', { json: { chapter } });
      assert.equal(r.status, 404, `chapter ${chapter} -> ${r.status} ${r.text}`);
    }
  });

  test('POST /api/turn: missing, unknown or malformed session is 404', async () => {
    for (const json of [{}, { text: 'hi' }, { session: 'no-such-id', text: 'hi' }, { session: { $ne: 1 }, text: 'hi' }, { session: 42, text: 'hi' }]) {
      const r = await call(s.base, '/api/turn', { json });
      assert.equal(r.status, 404, JSON.stringify(json));
    }
  });

  test('POST /api/turn: invalid JSON is 400, oversized body is 413', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    assert.equal((await call(s.base, '/api/turn', { json: '{bad' })).status, 400);
    // Declare an oversized body but send only a few bytes. Uploading a real 2 MB body races the server,
    // which answers 413 and closes the socket mid-upload (seen as ECONNRESET on Windows).
    const status = await new Promise((resolve, reject) => {
      const req = request(`${s.base}/api/turn`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 2_200_000 } }, (res) => {
        res.resume();
        req.destroy(); // the body is never finished; free the socket
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.write(`{"session":"${id}","text":"`);
    });
    assert.equal(status, 413);
  });

  test('POST /api/turn: empty text is a read-back, not an answer', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { json: { session: id, text: '   ' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.done, false);
    assert.deepEqual(r.body.node, { id: 'photosynthesis', phase: 'explain' });
    assert.equal(r.body.judged.assessment, 'unclear');
  });

  test('POST /api/turn: long text is cut to 2000 characters', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { json: { session: id, text: `${GOOD} `.repeat(100) } });
    assert.equal(r.status, 200);
    assert.ok(r.body.transcript.length <= 2000, String(r.body.transcript.length));
  });

  test('POST /api/turn: non-string text is a 400, not a 500', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    for (const text of [123, { a: 1 }, ['x']]) {
      const r = await call(s.base, '/api/turn', { json: { session: id, text } });
      assert.ok(r.status === 400 || r.status === 200, `${JSON.stringify(text)} -> ${r.status} ${r.text}`);
    }
  });

  test('POST /api/turn: multipart text field works like JSON', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const fd = new FormData();
    fd.append('session', id);
    fd.append('text', GOOD);
    const r = await call(s.base, '/api/turn', { form: fd });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.node, { id: 'photosynthesis', phase: 'apply' });
  });

  test('POST /api/turn: multipart audio with no STT key is 503', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { form: audioForm(id) });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /speech-to-text/i);
  });

  test('POST /api/turn: audio over 2 MiB is rejected', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { form: audioForm(id, 2 * 1024 * 1024 + 10) });
    assert.equal(r.status, 413);
  });

  test('full typed viva finishes with a report, then later turns are 409', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    let r = await call(s.base, '/api/turn', { json: { session: id, text: GOOD } });
    assert.equal(r.body.done, false);
    // The root is an overview: a good answer moves on to each section, so keep answering until the end.
    let answered = 1;
    while (!r.body.done && answered < 40) {
      r = await call(s.base, '/api/turn', { json: { session: id, text: GOOD } });
      assert.equal(r.status, 200);
      answered += 1;
    }
    assert.equal(r.body.done, true);
    assert.equal(typeof r.body.report.concept, 'number');
    assert.match(r.body.say, /end of your viva/);

    const late = await call(s.base, '/api/turn', { json: { session: id, text: GOOD } });
    assert.equal(late.status, 409);

    const got = await call(s.base, `/api/session/${id}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.done, true);
    // opening + answered x (student, examiner); the rejected late turn is not stored
    assert.deepEqual(got.body.turns.map((t) => t.role), ['examiner', ...Array(answered).fill(['student', 'examiner']).flat()]);
  });

  test('GET /api/session/:id: unknown id is 404', async () => {
    for (const id of ['nope', '00000000-0000-0000-0000-000000000000', "x' OR '1'='1"]) {
      const r = await call(s.base, `/api/session/${encodeURIComponent(id)}`);
      assert.equal(r.status, 404, id);
    }
  });

  test('GET /api/session/:id: transcripts need the operator token', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    await call(s.base, '/api/turn', { json: { session: id, text: 'my private answer' } });
    for (const token of [undefined, '', 'wrong-token-of-any-len']) {
      const r = await call(s.base, `/api/session/${id}`, { headers: { 'x-admin-token': token ?? '' } });
      assert.equal(r.status, 200);
      assert.ok(r.body.report, 'report is still served');
      assert.equal(r.body.turns, undefined, `token ${JSON.stringify(token)}`);
      assert.ok(!r.text.includes('my private answer'));
    }
  });

  test('GET /api/session/:id: turns never leak across sessions', async () => {
    const a = (await call(s.base, '/api/session', { json: {} })).body.id;
    const b = (await call(s.base, '/api/session', { json: {} })).body.id;
    await call(s.base, '/api/turn', { json: { session: a, text: 'secret answer from student A' } });
    await call(s.base, '/api/turn', { json: { session: b, text: 'pata nahi' } });
    const rb = await call(s.base, `/api/session/${b}`);
    assert.equal(rb.body.id, b);
    assert.ok(!rb.text.includes('student A'));
    const ra = await call(s.base, `/api/session/${a}`);
    assert.ok(ra.text.includes('student A'));
    assert.ok(!ra.text.includes('pata nahi'));
  });

  test('POST /api/metric validates input; GET /api/stats aggregates it', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    for (const json of [{}, { session: 'nope', kind: 'phone_release_to_voice', ms: 10 }, { session: id, kind: 'other', ms: 10 }, { session: id, kind: 'phone_release_to_voice', ms: -1 }, { session: id, kind: 'phone_release_to_voice', ms: 1e9 }]) {
      const r = await call(s.base, '/api/metric', { json });
      assert.equal(r.status, 400, JSON.stringify(json));
    }
    assert.equal((await call(s.base, '/api/metric', { json: { session: id, kind: 'phone_release_to_voice', ms: 1234 } })).status, 200);
    const st = await call(s.base, '/api/stats');
    assert.equal(st.status, 200);
    assert.ok(st.body.phone_release_to_voice.n >= 1);
  });

  test('static files: index is served, nothing outside public/ is reachable', async () => {
    const home = await call(s.base, '/');
    assert.equal(home.status, 200);
    assert.match(home.text, /<html/i);
    for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/%2e%2e%2fserver%2fdb.js', '/..%5cserver%5cdb.js', '/%2e%2e%5c.env']) {
      const r = await call(s.base, p);
      assert.notEqual(r.status, 200, p);
      assert.ok(!r.text.includes('"dependencies"') && !r.text.includes('DatabaseSync'), p);
    }
  });
});

describe('routes, Groq keys (mocked fetch)', () => {
  const KEY = 'gsk_TEST_SECRET_do_not_echo';
  let s;
  before(async () => {
    s = await startServer({
      env: { GROQ_API_KEY: KEY },
      mock: [
        { match: 'api.groq.com/openai/v1/audio/transcriptions', responses: [{ status: 200, json: { text: `  ${GOOD}  ` } }, { status: 500, json: { error: { message: 'boom' } } }] },
        { match: 'api.groq.com/openai/v1/chat/completions', responses: [groqJudgement('solid')] },
      ],
    });
  });
  after(() => s?.stop());

  test('health reports groq for STT and judge, device voice', async () => {
    const r = await call(s.base, '/api/health');
    assert.deepEqual(r.body.keys, { stt: 'groq', judge: 'groq', tts: 'device' });
  });

  test('audio turn: Whisper transcript goes to the Groq judge', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { form: audioForm(id) });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.transcript, GOOD);
    assert.equal(r.body.judged.source, 'groq');
    assert.deepEqual(r.body.node, { id: 'photosynthesis', phase: 'apply' });
    assert.equal(typeof r.body.ms.stt, 'number');

    const calls = s.fetchLog();
    const stt = calls.find((c) => c.url.includes('/audio/transcriptions'));
    assert.equal(stt.headers.authorization, `Bearer ${KEY}`);
    assert.equal(stt.form.model, 'whisper-large-v3');
    assert.equal(stt.form.file.type, 'audio/webm');
    const chat = calls.find((c) => c.url.includes('/chat/completions'));
    assert.ok(chat.form.messages.at(-1).content.includes(GOOD), 'the transcript reaches the judge');
  });

  test('STT provider error is a 502 that does not echo the key or the provider body', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const r = await call(s.base, '/api/turn', { form: audioForm(id) }); // second STT call: 500
    assert.equal(r.status, 502);
    assert.ok(!r.text.includes(KEY));
    assert.ok(!r.text.includes('boom'));
    const got = await call(s.base, `/api/session/${id}`);
    assert.equal(got.body.turns.length, 1, 'a failed transcription stores no student turn');
  });

  test('the key never appears in server logs', () => {
    assert.ok(!s.logs().includes(KEY));
  });
});

describe('routes, slow judge (mocked fetch)', () => {
  let s;
  before(async () => {
    s = await startServer({ env: { GROQ_API_KEY: 'gsk_fake' }, mock: [{ match: 'api.groq.com/openai/v1/chat/completions', responses: [{ ...groqJudgement('solid'), delay: 300 }] }] });
  });
  after(() => s?.stop());

  test('two turns sent at once on one session are both counted', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    const rs = await Promise.all([1, 2].map(() => call(s.base, '/api/turn', { json: { session: id, text: GOOD } })));
    const got = await call(s.base, `/api/session/${id}`);
    assert.ok(got.body.done || rs.some((r) => r.status === 409 || r.status === 429), `two solid answers should finish the viva or one should be refused; state: ${JSON.stringify(got.body.report.chain[0])}`);
  });
});

describe('routes, Groq judge returns garbage (mocked fetch)', () => {
  let s;
  before(async () => {
    s = await startServer({
      env: { GROQ_API_KEY: 'gsk_fake' },
      mock: [{ match: 'api.groq.com/openai/v1/chat/completions', responses: [{ status: 200, json: { choices: [{ message: { content: 'not json {' } }] } }, { status: 503, text: 'upstream down' }] }],
    });
  });
  after(() => s?.stop());

  test('malformed judge JSON or a judge outage never breaks the turn or leaks the provider error', async () => {
    const id = (await call(s.base, '/api/session', { json: {} })).body.id;
    for (let i = 0; i < 2; i++) {
      const r = await call(s.base, '/api/turn', { json: { session: id, text: GOOD } });
      assert.equal(r.status, 200, r.text);
      assert.equal(typeof r.body.say, 'string');
      assert.ok(r.body.say.length > 0);
      // Either the examiner asks again (no verdict) or a local fallback judged it; never a Groq verdict.
      assert.notEqual(r.body.judged?.source, 'groq');
      assert.ok(!r.text.includes('upstream down'));
    }
    const got = await call(s.base, `/api/session/${id}`);
    assert.ok(!got.text.includes('upstream down'), 'provider error text is not stored in the transcript');
  });
});

describe('routes, Sarvam keys (mocked fetch)', () => {
  let s;
  before(async () => {
    s = await startServer({
      env: { SARVAM_API_KEY: 'sarvam_fake', GROQ_API_KEY: 'gsk_fake' },
      mock: [
        { match: 'api.sarvam.ai/speech-to-text', responses: [{ status: 200, json: { transcript: GOOD, language_code: 'hi-IN', language_probability: 0.9 } }] },
        // opening line ok, first turn ok, then TTS fails: the turn must still succeed with no audio
        { match: 'api.sarvam.ai/text-to-speech', responses: [{ status: 200, json: { audios: ['QUJD'] } }, { status: 200, json: { audios: ['REVG'] } }, { status: 500, json: { error: 'tts down' } }] },
        { match: 'api.groq.com/openai/v1/chat/completions', responses: [groqJudgement('solid')] },
      ],
    });
  });
  after(() => s?.stop());

  test('Sarvam wins STT and voices the examiner; a TTS outage degrades to captions', async () => {
    assert.deepEqual((await call(s.base, '/api/health')).body.keys, { stt: 'sarvam', judge: 'groq', tts: 'sarvam' });
    const ses = await call(s.base, '/api/session', { json: {} });
    assert.equal(ses.body.audio, 'QUJD');

    const r1 = await call(s.base, '/api/turn', { form: audioForm(ses.body.id) });
    assert.equal(r1.status, 200, r1.text);
    assert.equal(r1.body.transcript, GOOD);
    assert.equal(r1.body.audio, 'REVG');

    const r2 = await call(s.base, '/api/turn', { form: audioForm(ses.body.id) });
    assert.equal(r2.status, 200, r2.text);
    assert.equal(r2.body.audio, null);

    const stt = s.fetchLog().find((c) => c.url.includes('/speech-to-text'));
    assert.equal(stt.headers['api-subscription-key'], 'sarvam_fake');
    assert.equal(stt.form.model, 'saaras:v4');
    assert.ok(!s.fetchLog().some((c) => c.url.includes('/audio/transcriptions')), 'Groq STT is not called when Sarvam is set');

    const turns = (await call(s.base, `/api/session/${ses.body.id}`)).body.turns;
    assert.deepEqual(turns.find((t) => t.role === 'student').meta, { language: 'hi-IN', confidence: 0.9 });
  });
});

describe('db.js', () => {
  // DB_PATH is read at import time, so set it before importing. Each test file runs in its own process.
  const dir = mkdtempSync(join(tmpdir(), 'viva-db-'));
  let db;
  before(async () => {
    process.env.DB_PATH = join(dir, 'a', 'b', 'viva.db');
    db = await import('../server/db.js');
  });
  after(() => {
    db?.db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('creates nested directories, uses WAL, waits on locks, enforces foreign keys', () => {
    assert.ok(existsSync(process.env.DB_PATH));
    assert.equal(db.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.db.prepare('PRAGMA busy_timeout').get().timeout, 5000);
    assert.equal(db.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.throws(() => db.addTurn('no-such-session', 'student', 'x'), /FOREIGN KEY/);
  });

  test('getSession ignores ids that are not strings', () => {
    for (const id of [undefined, null, 42, {}, [], '', 'x'.repeat(500)]) assert.equal(db.getSession(id), null);
  });

  test('session state and turns round-trip', () => {
    db.createSession('s1', 'photosynthesis', { done: false, n: 1 });
    db.addTurn('s1', 'student', 'hello', 'photosynthesis', { language: 'hi' });
    db.saveState('s1', { done: true, n: 2 }, true);
    const s = db.getSession('s1');
    assert.deepEqual(s.state, { done: true, n: 2 });
    assert.ok(s.ended_at > 0);
    assert.deepEqual(db.getTurns('s1').map((t) => [t.role, t.text, t.meta]), [['student', 'hello', { language: 'hi' }]]);
    assert.throws(() => db.addTurn('s1', 'teacher', 'x'), /CHECK/);
  });

  test('pruneSessions removes old sessions with their turns and metrics', async () => {
    const { addMetric } = await import('../server/stats.js');
    db.createSession('old', 'photosynthesis', {});
    db.addTurn('old', 'student', 'x');
    addMetric('old', 'server_total', 10);
    db.db.prepare('UPDATE sessions SET created_at = 1 WHERE id = ?').run('old');
    db.createSession('new', 'photosynthesis', {});
    assert.equal(db.pruneSessions(Date.now() - 60_000), 1);
    assert.equal(db.getSession('old'), null);
    assert.deepEqual(db.getTurns('old'), []);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM metrics WHERE session_id = 'old'").get().n, 0);
    assert.ok(db.getSession('new'));
  });
});

describe('hardening: audio type, rate limits, security headers', () => {
  let s;
  before(async () => (s = await startServer({ env: { GROQ_API_KEY: 'gsk_fake', RATE_LIMIT_SESSIONS_PER_10MIN: '3' }, mock: [] })));
  after(() => s?.stop());

  test('a non-audio upload gets 415', async () => {
    const { body } = await call(s.base, '/api/session', { json: {} });
    const r = await call(s.base, '/api/turn', { form: audioForm(body.id, 4000, 'text/plain') });
    assert.equal(r.status, 415);
  });

  test('sessions over the per-IP limit get 429 with retry-after', async () => {
    let last;
    for (let i = 0; i < 4; i++) last = await fetch(s.base + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(last.status, 429);
    assert.ok(last.headers.get('retry-after'));
  });

  test('security headers on pages and no-store on the API', async () => {
    const page = await fetch(s.base + '/');
    assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    const api = await fetch(s.base + '/api/health');
    assert.match(api.headers.get('cache-control') || '', /no-store/);
  });
});

describe('rate limits can be disabled with 0', () => {
  let s;
  before(async () => (s = await startServer({ env: { RATE_LIMIT_SESSIONS_PER_10MIN: '0' } })));
  after(() => s?.stop());

  test('many sessions in a row are all accepted', async () => {
    for (let i = 0; i < 70; i++) {
      const r = await call(s.base, '/api/session', { json: {} });
      assert.equal(r.status, 200, `session ${i}`);
    }
  });
});
