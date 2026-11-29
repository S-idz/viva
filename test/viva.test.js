// Engine tests: scripted student paths, no keys, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newState, step, report } from '../server/viva.js';
import { mockJudge } from '../server/examiner.js';

const chapter = JSON.parse(readFileSync(new URL('../content/photosynthesis.json', import.meta.url)));
const j = (assessment, words = 3, heard = true) => ({ heard_clearly: heard, assessment, words_score: words, evidence: assessment });

function run(script) {
  const state = newState(chapter);
  const log = [];
  for (const [id, phase, judgement] of script) {
    assert.deepEqual(state.cur, { id, phase }, `expected ${id}/${phase}, at ${JSON.stringify(state.cur)}`);
    log.push(step(chapter, state, judgement).kind);
  }
  return { state, log };
}

test('strong student: two solid answers on the root ends the viva, prerequisites assumed', () => {
  const { state, log } = run([
    ['photosynthesis', 'explain', j('solid', 5)],
    ['photosynthesis', 'apply', j('solid')],
  ]);
  assert.equal(log.at(-1), 'finish');
  const r = report(chapter, state);
  assert.equal(r.concept, 10);
  assert.equal(r.words, 10);
  assert.equal(r.stuck, null);
});

test('Priya: explains in her own words, stuck at diffusion', () => {
  const { state } = run([
    ['photosynthesis', 'explain', j('shaky', 5)],
    ['photosynthesis', 'apply', j('missing')],
    ['light_chlorophyll', 'explain', j('solid', 5)],
    ['light_chlorophyll', 'apply', j('solid')],
    ['co2_entry', 'explain', j('dont_know', 4)],
    ['diffusion', 'explain', j('missing', 4)],
    ['water_transport', 'explain', j('solid', 5)],
    ['water_transport', 'apply', j('solid')],
    ['food_storage', 'explain', j('solid', 4)],
    ['food_storage', 'apply', j('solid')],
  ]);
  assert.equal(state.done, true);
  const r = report(chapter, state);
  assert.equal(r.stuck.id, 'diffusion');
  assert.ok(r.words >= 7, `words ${r.words}`);
});

test('Rahul: recites, cannot apply -> shaky, low own-words score', () => {
  const { state } = run([
    ['photosynthesis', 'explain', j('solid', 1)],
    ['photosynthesis', 'apply', j('missing')],
    ['light_chlorophyll', 'explain', j('solid', 1)],
    ['light_chlorophyll', 'apply', j('missing')],
    ['energy_conversion', 'explain', j('missing', 1)],
  ]);
  const r = report(chapter, state);
  assert.equal(r.chain.find((c) => c.id === 'photosynthesis').status, 'shaky');
  assert.equal(r.stuck.id, 'energy_conversion');
  assert.equal(r.words, 0);
});

test('mishear triggers read-back, twice at most, then counts as missing', () => {
  const state = newState(chapter);
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'readback');
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'readback');
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'next');
  assert.equal(state.status.photosynthesis.final, 'missing');
  assert.equal(state.cur.id, 'light_chlorophyll');
});

test('off-topic answer is redirected to the same question', () => {
  const state = newState(chapter);
  assert.equal(step(chapter, state, j('off_topic')).kind, 'redirect');
  assert.deepEqual(state.cur, { id: 'photosynthesis', phase: 'explain' });
});

test('keyword fallback recognises "pata nahi" and a good answer', () => {
  const root = chapter.nodes[0];
  assert.equal(mockJudge(root, 'pata nahi sir').assessment, 'dont_know');
  assert.equal(mockJudge(root, 'plants sunlight, carbon dioxide aur water se glucose banate hain aur oxygen release karte hain').assessment, 'solid');
});
