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

    // One id per request, echoed to the phone and sent to the AI service, so a turn can be traced end to end.
    const res = await fetch(`${s.base}/api/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'stage-turn-3' },
      body: JSON.stringify({ session: ses.body.id, text: 'current same rehta hai' }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-request-id'), 'stage-turn-3');
    assert.equal(s.fetchLog().filter((c) => c.url.includes('/judge')).at(-1).headers['x-request-id'], 'stage-turn-3');
    const own = await fetch(`${s.base}/api/health`, { headers: { 'x-request-id': 'bad id <script>' } });
    assert.match(own.headers.get('x-request-id'), /^[0-9a-f-]{36}$/, 'an unsafe inbound id is replaced');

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

describe('teacher heatmap and labels (AI service mocked)', () => {
  const CLASS = '3f2b1c4d-5e6f-4a1b-8c2d-9e0f1a2b3c4d';
  const DIAG = '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
  const teacher = { headers: { cookie: 'sb_at=teacher-token' } };
  let s;
  before(async () => {
    s = await startServer({
      env: { AI_URL: 'http://ai.mock', INTERNAL_TOKEN: 'test-internal' },
      mock: [
        {
          match: `ai.mock/classes/${CLASS}/heatmap`,
          responses: [{ status: 200, json: { class: { id: CLASS, name: '10A' }, chapter: 'electricity', students_assessed: 4, novel: 1, rows: [
            { misconception_id: USED_UP, concept: 'circuit', students_confirmed: 3, students_suspected: 1, students_cleared: 0, agree: 2, disagree: 0 },
            { misconception_id: 'elec.removed.from_bank', concept: 'circuit', students_confirmed: 1, students_suspected: 0, students_cleared: 0, agree: 0, disagree: 0 },
          ] } }],
        },
        { match: `ai.mock/classes/${CLASS}/diagnoses`, responses: [{ status: 200, json: [{ id: DIAG, nickname: 'asha', quote: 'kha leta hai', label: null }] }] },
        { match: `ai.mock/diagnoses/${DIAG}/label`, responses: [{ status: 200, json: { id: DIAG, verdict: 'agree' } }] },
      ],
    });
  });
  after(() => s?.stop());

  test('heatmap rows carry the bank statement in the viewer language; unknown ids are dropped', async () => {
    const r = await call(s.base, `/api/classes/${CLASS}/heatmap?chapter=electricity&lang=hi`, teacher);
    assert.equal(r.status, 200);
    assert.equal(r.body.rows.length, 1);
    assert.equal(r.body.rows[0].misconception_id, USED_UP);
    assert.match(r.body.rows[0].statement, /बल्ब में धारा खर्च/);
    assert.match(r.body.rows[0].concept_name, /परिपथ/);
    const sent = s.fetchLog().find((c) => c.url.includes('/heatmap'));
    assert.equal(sent.headers.authorization, 'Bearer teacher-token');
    assert.equal(sent.headers['x-internal-token'], 'test-internal');
  });

  test('ids and chapters are validated before reaching the AI service URL', async () => {
    const before = s.fetchLog().length;
    for (const path of [
      '/api/classes/..%2F..%2Fjudge/heatmap?chapter=electricity',
      `/api/classes/${CLASS}/heatmap?chapter=../../me`,
      `/api/classes/${CLASS}/heatmap?chapter=photosynthesis-x`,
      `/api/classes/${CLASS}/diagnoses?chapter=electricity&misconception=not.in.bank`,
    ]) {
      assert.equal((await call(s.base, path, teacher)).status, 404, path);
    }
    assert.equal((await call(s.base, '/api/diagnoses/abc/label', { ...teacher, method: 'PUT', json: { verdict: 'agree' } })).status, 404);
    assert.equal(s.fetchLog().length, before, 'nothing was forwarded');
  });

  test('evidence list and label are forwarded as the signed-in teacher', async () => {
    const list = await call(s.base, `/api/classes/${CLASS}/diagnoses?chapter=electricity&misconception=${USED_UP}`, teacher);
    assert.deepEqual(list.body.map((d) => d.nickname), ['asha']);
    const fwd = s.fetchLog().find((c) => c.url.includes('/diagnoses?'));
    assert.match(fwd.url, new RegExp(`misconception=${USED_UP.replaceAll('.', '\\.')}`));

    const r = await call(s.base, `/api/diagnoses/${DIAG}/label`, { ...teacher, method: 'PUT', json: { verdict: 'agree' } });
    assert.deepEqual(r.body, { id: DIAG, verdict: 'agree' });
    const put = s.fetchLog().find((c) => c.url.includes('/label'));
    assert.equal(put.method, 'PUT');
    assert.deepEqual(put.form, { verdict: 'agree' });
  });

  test('signed out: no cookie means 401 and nothing forwarded', async () => {
    const before = s.fetchLog().length;
    const r = await call(s.base, `/api/classes/${CLASS}/heatmap?chapter=electricity`);
    assert.equal(r.status, 401);
    assert.equal(s.fetchLog().length, before);
  });

  test('health marks which chapters support diagnosis', async () => {
    const h = await call(s.base, '/api/health');
    const byId = Object.fromEntries(h.body.chapters.map((c) => [c.id, c.diagnosis]));
    // Checked per chapter, not as one list, so adding a chapter does not break this test.
    assert.equal(byId.electricity, true);
    assert.equal(byId.life_processes, false);
    assert.equal(byId.photosynthesis, false);
    assert.equal(byId.acids_bases_salts, false);
  });
});
