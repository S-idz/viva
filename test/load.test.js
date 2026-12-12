// The class load test (scripts/load/classes.mjs): options, percentiles, and short runs against a real
// keyless server.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, percentile, summarise, studentRequests, runLoad, format } from '../scripts/load/classes.mjs';
import { startServer } from './helpers/server.js';

describe('options and statistics', () => {
  test('defaults: one class of 40 students, a full 18-answer viva', () => {
    const o = parseArgs([]);
    assert.deepEqual(o, { url: 'http://127.0.0.1:3000', classes: 1, students: 40, turns: 18, duration: 20, chapter: 'photosynthesis' });
  });

  test('overrides, trailing slash dropped; bad values refused', () => {
    const o = parseArgs(['--url', 'http://127.0.0.1:3507/', '--classes', '3', '--duration', '5']);
    assert.equal(o.url, 'http://127.0.0.1:3507');
    assert.equal(o.classes, 3);
    assert.equal(o.duration, 5);
    assert.throws(() => parseArgs(['--classes', '0']), /positive/);
    assert.throws(() => parseArgs(['--students', '2.5']), /whole numbers/);
    assert.throws(() => parseArgs(['--nope', '1']), /unknown/);
    assert.throws(() => parseArgs(['--classes']), /incomplete/);
  });

  test('nearest-rank percentiles', () => {
    const v = Array.from({ length: 100 }, (_, i) => 100 - i); // 100..1, unsorted on purpose
    assert.equal(percentile(v, 0.5), 50);
    assert.equal(percentile(v, 0.9), 90);
    assert.equal(percentile(v, 0.99), 99);
    assert.equal(percentile([], 0.5), null);
    assert.deepEqual(summarise([3, 1, 2]), { n: 3, p50: 2, p90: 3, p99: 3, max: 3 });
  });

  test('a student starts a viva, answers, and starts again when there is no session or the viva ended', () => {
    const seen = [];
    const reqs = studentRequests({ chapter: 'electricity', turns: 2 }, (kind, code) => seen.push(`${kind}:${code}`));
    assert.equal(reqs.length, 3);
    assert.deepEqual(JSON.parse(reqs[0].body), { chapter: 'electricity' });
    const ctx = {};
    assert.equal(reqs[1].setupRequest(reqs[1], ctx), null, 'no session yet');
    reqs[0].onResponse(200, JSON.stringify({ id: 'abc' }), ctx);
    assert.equal(JSON.parse(reqs[1].setupRequest(reqs[1], ctx).body).session, 'abc');
    reqs[1].onResponse(200, JSON.stringify({ done: true }), ctx);
    assert.equal(reqs[2].setupRequest(reqs[2], ctx), null, 'viva ended');
    reqs[0].onResponse(429, '{"error":"Too many requests"}', {});
    assert.deepEqual(seen, ['session:200', 'turn:200', 'session:429']);
  });
});

describe('runs against a keyless server', () => {
  test('rate limits off: turns succeed and latencies are reported', async (t) => {
    const s = await startServer({ env: { RATE_LIMIT_SESSIONS_PER_10MIN: '0', RATE_LIMIT_TURNS_PER_MIN: '0' } });
    t.after(() => s.stop());
    const r = await runLoad(parseArgs(['--url', s.base, '--students', '3', '--turns', '4', '--duration', '1']));
    assert.ok(r.session.n >= 3, `sessions: ${r.session.n}`);
    assert.ok(r.turn.n > r.session.n, `turns: ${r.turn.n}`);
    assert.deepEqual(Object.keys(r.turn.status), ['200']);
    assert.equal(r.errors, 0);
    assert.ok(r.turn.p50 <= r.turn.p90 && r.turn.p90 <= r.turn.p99);
    assert.match(format(r), /turns\/s: /);
  });

  test('default per-IP limits show up as 429s, with a note on how to measure the server itself', async (t) => {
    const s = await startServer({ env: { RATE_LIMIT_SESSIONS_PER_10MIN: '2' } });
    t.after(() => s.stop());
    const r = await runLoad(parseArgs(['--url', s.base, '--students', '3', '--turns', '1', '--duration', '1']));
    assert.equal(r.session.status[200], 2);
    assert.ok(r.session.status[429] > 0);
    assert.match(format(r), /RATE_LIMIT_SESSIONS_PER_10MIN=0/);
  });

  test('refuses a server with provider keys, so no quota is spent', async (t) => {
    const s = await startServer({ env: { GROQ_API_KEY: 'test-key' } });
    t.after(() => s.stop());
    await assert.rejects(runLoad(parseArgs(['--url', s.base, '--duration', '1'])), /provider keys set/);
  });
});
