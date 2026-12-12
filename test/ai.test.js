// The AI-service client: off without AI_URL, and any failure means "use the local judge".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiJudge, aiEnabled, readCookies, aiCall, aiBreaker, asUser } from '../server/ai.js';

const node = { id: 'diffusion', name: 'Diffusion', core: 'high to low concentration' };
const args = { node, phase: 'explain', question: 'What is diffusion?', transcript: 'gas phailti hai', recent: [] };

test('disabled without AI_URL', async () => {
  delete process.env.AI_URL;
  assert.equal(aiEnabled(), false);
  assert.equal(await aiJudge(args), null);
});

test('maps a verdict and marks the source; null when no model verdict or service down', async (t) => {
  process.env.AI_URL = 'http://ai.test';
  t.after(() => delete process.env.AI_URL);
  const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
  t.mock.method(globalThis, 'fetch', reply({ verdict: { assessment: 'missing', heard_clearly: true, words_score: 2 }, source: 'groq', uncertain: true }));
  const v = await aiJudge(args);
  assert.equal(v.source, 'ai:groq');
  assert.equal(v.uncertain, true);
  t.mock.method(globalThis, 'fetch', reply({ verdict: null, source: 'none' }));
  assert.equal(await aiJudge(args), null);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('ECONNREFUSED'); });
  assert.equal(await aiJudge(args), null);
});

test('reads cookies and skips malformed percent-encoding', () => {
  assert.deepEqual(readCookies({ headers: { cookie: 'a=1; sb_at=x%3Dy' } }), { a: '1', sb_at: 'x=y' });
  assert.deepEqual(readCookies({ headers: { cookie: 'bad=%E0%A4%A; sb_at=ok%201; broken=%ZZ' } }), { sb_at: 'ok 1' });
});

test('the breaker: after 3 calls with no answer, calls fail fast without touching the network', async (t) => {
  process.env.AI_URL = 'http://ai.test';
  t.after(() => {
    delete process.env.AI_URL;
    aiBreaker.reset();
  });
  aiBreaker.reset();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    throw new Error('ECONNREFUSED');
  });
  for (let i = 0; i < 3; i++) assert.equal((await aiCall('/judge', { body: {} })).status, 503);
  assert.equal(calls, 3);
  assert.equal(aiBreaker.state(), 'open');
  const r = await aiCall('/judge', { body: {} });
  assert.equal(r.status, 503);
  assert.equal(r.breaker, 'open');
  assert.equal(await aiJudge(args), null, 'the turn falls back to the local judge');
  assert.equal(calls, 3, 'no request while open');
});

test('the breaker: a 5xx answer means the service is up and does not count against it', async (t) => {
  process.env.AI_URL = 'http://ai.test';
  t.after(() => {
    delete process.env.AI_URL;
    aiBreaker.reset();
  });
  aiBreaker.reset();
  t.mock.method(globalThis, 'fetch', async () => new Response('{"detail":"upstream"}', { status: 502 }));
  for (let i = 0; i < 5; i++) assert.equal((await aiCall('/auth/teacher/login', { body: {} })).status, 502);
  assert.equal(aiBreaker.state(), 'closed');
});

test('x-request-id goes to the AI service; an outage during refresh keeps the session cookies', async (t) => {
  process.env.AI_URL = 'http://ai.test';
  t.after(() => {
    delete process.env.AI_URL;
    aiBreaker.reset();
  });
  aiBreaker.reset();
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push({ url: String(url), id: init.headers['x-request-id'] });
    if (String(url).endsWith('/auth/refresh')) return new Response('{"detail":"auth down"}', { status: 502 });
    return new Response('{"detail":"expired"}', { status: 401 });
  });
  const headers = {};
  const reply = { header: (k, v) => (headers[k] = v) };
  const req = { id: 'turn-42', headers: { cookie: 'sb_at=old; sb_rt=refresh' } };
  const r = await asUser(req, reply, '/me', { method: 'GET' });
  assert.equal(r.status, 502, 'the outage is reported, not "session expired"');
  assert.equal(headers['set-cookie'], undefined, 'cookies are not cleared');
  assert.deepEqual(seen.map((c) => c.id), ['turn-42', 'turn-42']);
});
