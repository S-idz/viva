// The AI-service client: off without AI_URL, and any failure means "use the local judge".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiJudge, aiEnabled, readCookies } from '../server/ai.js';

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
