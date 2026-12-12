// The AI-service circuit breaker's state machine, on fake time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBreaker } from '../server/breaker.js';

const clock = () => {
  let t = 1_000;
  return { now: () => t, tick: (ms) => (t += ms) };
};
const flush = () => new Promise((r) => setImmediate(r));

test('opens after N consecutive failures; a success in between resets the count', () => {
  const c = clock();
  const b = createBreaker({ failures: 3, cooldownMs: 10_000, now: c.now });
  b.failure();
  b.failure();
  b.success();
  b.failure();
  b.failure();
  assert.equal(b.state(), 'closed');
  assert.equal(b.allow(), true);
  b.failure();
  assert.equal(b.state(), 'open');
  assert.equal(b.allow(), false);
  assert.deepEqual(b.snapshot(), { state: 'open', failures: 0, retry_in_ms: 10_000 });
  c.tick(4_000);
  assert.equal(b.snapshot().retry_in_ms, 6_000);
});

test('without a probe: after the cool-down one real call is the trial; success closes', () => {
  const c = clock();
  const changes = [];
  const b = createBreaker({ failures: 1, cooldownMs: 5_000, now: c.now });
  b.onChange = (from, to) => changes.push(`${from}->${to}`);
  b.failure();
  c.tick(4_999);
  assert.equal(b.allow(), false, 'still cooling down');
  c.tick(1);
  assert.equal(b.allow(), true, 'the trial call');
  assert.equal(b.state(), 'half_open');
  assert.equal(b.allow(), false, 'only one trial at a time');
  b.success();
  assert.equal(b.state(), 'closed');
  assert.equal(b.allow(), true);
  assert.deepEqual(changes, ['closed->open', 'open->half_open', 'half_open->closed']);
});

test('without a probe: a failed trial opens it for another full cool-down', () => {
  const c = clock();
  const b = createBreaker({ failures: 2, cooldownMs: 5_000, now: c.now });
  b.failure();
  b.failure();
  c.tick(5_000);
  assert.equal(b.allow(), true);
  b.failure();
  assert.equal(b.state(), 'open', 'one failure in half-open is enough');
  c.tick(4_000);
  assert.equal(b.allow(), false);
  c.tick(1_000);
  assert.equal(b.allow(), true);
});

test('a trial that never reports back is replaced after a cool-down', () => {
  const c = clock();
  const b = createBreaker({ failures: 1, cooldownMs: 5_000, now: c.now });
  b.failure();
  c.tick(5_000);
  assert.equal(b.allow(), true);
  c.tick(4_000);
  assert.equal(b.allow(), false);
  c.tick(1_000);
  assert.equal(b.allow(), true);
});

test('with a probe: real calls stay refused; the background probe closes or re-opens it', async () => {
  const c = clock();
  let healthy = false;
  let probes = 0;
  const b = createBreaker({ failures: 1, cooldownMs: 5_000, now: c.now, probe: async () => (probes++, healthy) });
  b.failure();
  c.tick(5_000);
  assert.equal(b.allow(), false, 'the probe runs instead of a real call');
  assert.equal(b.state(), 'half_open');
  assert.equal(b.allow(), false);
  await flush();
  assert.equal(probes, 1, 'one probe, not one per call');
  assert.equal(b.state(), 'open', 'probe said unhealthy');

  c.tick(5_000);
  healthy = true;
  assert.equal(b.allow(), false);
  await flush();
  assert.equal(probes, 2);
  assert.equal(b.state(), 'closed');
  assert.equal(b.allow(), true);
});

test('a probe that throws counts as a failure', async () => {
  const c = clock();
  const b = createBreaker({ failures: 1, cooldownMs: 1_000, now: c.now, probe: async () => { throw new Error('ECONNREFUSED'); } });
  b.failure();
  c.tick(1_000);
  b.allow();
  await flush();
  assert.equal(b.state(), 'open');
});

test('a late failure while open does not extend the cool-down', () => {
  const c = clock();
  const b = createBreaker({ failures: 1, cooldownMs: 5_000, now: c.now });
  b.failure();
  c.tick(4_000);
  b.failure();
  c.tick(1_000);
  assert.equal(b.allow(), true);
});
