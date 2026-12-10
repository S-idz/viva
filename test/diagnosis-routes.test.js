// End to end over HTTP: the real server, with the AI service mocked inside the server process
// (test/helpers/mock-fetch.mjs). Checks what the server sends the AI service and what the student sees.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, call } from './helpers/server.js';

const USED_UP = 'elec.circuit.current_used_up';
const verdict = (assessment, extra = {}) => ({
  status: 200,
  json: {
    verdict: { heard_clearly: true, assessment, words_score: 3, evidence: 'mock', misconception_id: 'none', evidence_quote: '', missing_idea: '', confidence: 'high', ...extra },
    source: 'groq',
    uncertain: false,
    reason: null,
    calls: 1,
  },
});

describe('diagnosis through the AI service (mocked)', () => {
  let s;
  before(async () => {
    s = await startServer({
      env: { AI_URL: 'http://ai.mock', INTERNAL_TOKEN: 'test-internal' },
      mock: [{
        match: 'ai.mock/judge',
        responses: [
          verdict('missing', { misconception_id: USED_UP, evidence_quote: 'current kha leta hai' }), // explain answer
          verdict('missing', { misconception_id: USED_UP, evidence_quote: 'kam current' }), // probe answer
          verdict('solid'),
        ],
      }],
    });
  });
  after(() => s?.stop());

  test('named misconception -> authored probe -> resume -> report with evidence and fix', async () => {
    const ses = await call(s.base, '/api/session', { json: { chapter: 'electricity' } });
    assert.equal(ses.status, 200);

    const t1 = await call(s.base, '/api/turn', { json: { session: ses.body.id, text: 'bulb thoda current kha leta hai' } });
    assert.equal(t1.status, 200);
    assert.match(t1.body.say, /One quick question on that\. An ammeter before the bulb reads 0\.5 A/);
    assert.equal(t1.body.judged.assessment, 'missing');
    assert.equal(t1.body.misconception, undefined, 'the diagnosis is never shown mid-viva');

    const t2 = await call(s.base, '/api/turn', { json: { session: ses.body.id, text: 'kam current aayega' } });
    assert.match(t2.body.say, /Now, back to the main questions\./);

    const calls = s.fetchLog().filter((c) => c.url.includes('/judge'));
    assert.equal(calls[0].headers['x-internal-token'], 'test-internal');
    const first = calls[0].form;
    assert.equal(first.concept.id, 'circuit');
    assert.ok(first.candidates.some((c) => c.id === USED_UP), 'bank candidates sent');
    assert.ok(first.candidates.every((c) => typeof c.statement === 'string' && Array.isArray(c.phrasings)));
    const probe = calls[1].form;
    assert.deepEqual(probe.candidates.map((c) => c.id), [USED_UP], 'probe is judged against its own wrong idea');
    assert.match(probe.concept.core, /^Also 0\.5 A/);
    assert.equal(probe.phase, 'apply');

    const rep = (await call(s.base, `/api/session/${ses.body.id}`)).body.report;
    assert.equal(rep.misconceptions.length, 1);
    assert.deepEqual(
      { id: rep.misconceptions[0].id, status: rep.misconceptions[0].status, quote: rep.misconceptions[0].quote },
      { id: USED_UP, status: 'confirmed', quote: 'current kha leta hai' },
    );

    const turns = (await call(s.base, `/api/session/${ses.body.id}`)).body.turns;
    const meta = turns.find((t) => t.role === 'examiner' && t.meta?.kind === 'diagnose').meta;
    assert.equal(meta.misconception, USED_UP);
    assert.equal(meta.quote, 'current kha leta hai');
  });
});
