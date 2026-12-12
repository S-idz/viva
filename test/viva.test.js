// Engine tests: scripted student paths, no keys, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newState, step, report, examinerLine, currentQuestion, validateChapter, MAX_ANSWERS } from '../server/viva.js';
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

test('strong student: the root is an overview, so each section is asked; what a solid section is built on is assumed', () => {
  const { state, asked, last } = drive(chapter, j('solid', 5));
  assert.equal(last.kind, 'finish');
  assert.deepEqual(asked, [
    'photosynthesis/explain', 'photosynthesis/apply',
    'light_chlorophyll/explain', 'light_chlorophyll/apply',
    'co2_entry/explain', 'co2_entry/apply',
    'water_transport/explain', 'water_transport/apply',
    'food_storage/explain', 'food_storage/apply',
  ]);
  assert.equal(state.status.energy_conversion.final, 'assumed');
  assert.equal(state.status.diffusion.final, 'assumed');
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

// ---- edge cases: synthetic chapters ----
const mk = (id, nodes, root = nodes[0][0]) => ({
  id,
  root,
  nodes: nodes.map(([nid, prereqs]) => ({ id: nid, name: nid.toUpperCase(), core: nid, explain_q: `explain ${nid}?`, apply_probe: `apply ${nid}?`, prereqs })),
});
const chainOf = (len) => {
  const ids = Array.from({ length: len }, (_, i) => `n${i}`);
  return mk('long', ids.map((id, i) => [id, i < ids.length - 1 ? [ids[i + 1]] : []]));
};
function drive(ch, answer, limit = 200) {
  const state = newState(ch);
  const asked = [];
  let r;
  for (let i = 0; i < limit && !state.done; i++) {
    asked.push(`${state.cur.id}/${state.cur.phase}`);
    r = step(ch, state, typeof answer === 'function' ? answer(state, i) : answer);
  }
  return { state, asked, last: r };
}

test('content validation: the shipped chapter is valid; broken graphs are rejected', () => {
  assert.doesNotThrow(() => validateChapter(chapter));
  assert.throws(() => validateChapter(mk('x', [['a', ['ghost']]])), /unknown prerequisite "ghost"/);
  assert.throws(() => validateChapter(mk('x', [['a', []]], 'nope')), /root "nope"/);
  assert.throws(() => validateChapter(mk('x', [['a', []], ['a', []]])), /duplicate/);
  assert.throws(() => validateChapter({ ...mk('x', [['a', []]]), nodes: [{ id: 'a', prereqs: [] }] }), /explain_q/);
  assert.doesNotThrow(() => validateChapter(mk('x', [['a', ['b']], ['b', ['a']]])), 'cycles are allowed');
});

test('unknown prerequisite id fails with a clear error, not a TypeError', () => {
  const ch = mk('x', [['a', ['ghost']]]);
  const state = newState(ch);
  step(ch, state, j('solid'));
  assert.throws(() => step(ch, state, j('solid')), /unknown concept "ghost"/);
});

test('cycles in prerequisites terminate and ask each concept at most once per phase', () => {
  const ch = mk('cyc', [['a', ['b']], ['b', ['c', 'a']], ['c', ['a', 'c']]]);
  for (const ans of [j('missing'), j('dont_know'), j('shaky'), j('solid')]) {
    const { state, asked } = drive(ch, ans);
    assert.equal(state.done, true, ans.assessment);
    assert.equal(new Set(asked).size, asked.length, `${ans.assessment}: ${asked}`);
  }
  // all solid on a cycle: the rest is assumed, without infinite recursion
  const r = report(ch, drive(ch, j('solid')).state);
  assert.deepEqual(r.chain.map((c) => c.status), ['solid', 'assumed', 'assumed']);
});

test('a shared prerequisite is asked once', () => {
  const ch = mk('shared', [['root', ['a', 'b']], ['a', ['c']], ['b', ['c']], ['c', []]]);
  const { asked } = drive(ch, j('missing'));
  assert.deepEqual(asked, ['root/explain', 'a/explain', 'c/explain', 'b/explain']);
});

test(`MAX_ANSWERS (${MAX_ANSWERS}) ends a long viva; read-backs do not count as answers`, () => {
  const ch = chainOf(30);
  let readbacks = 0;
  const { state, last } = drive(ch, (s) => (s.retries === 0 && readbacks++ < 5 ? j('unclear', 1, false) : j('missing')));
  assert.equal(last.kind, 'finish');
  assert.equal(state.answers, MAX_ANSWERS);
  assert.equal(state.order.length, MAX_ANSWERS);
  assert.equal(report(ch, state).stuck.id, `n${MAX_ANSWERS - 1}`);
});

test('the cap hitting mid-concept keeps the explained concept in the report', () => {
  const ch = chainOf(30);
  // 17 misses, then answer 18 is a good explain of n17: the viva ends before its apply probe
  const { state } = drive(ch, (s) => (s.answers < MAX_ANSWERS - 1 ? j('missing') : j('solid', 5)));
  assert.equal(state.done, true);
  const n17 = report(ch, state).chain.find((c) => c.id === 'n17');
  assert.equal(n17.status, 'shaky', 'explained but never applied');
});

test('step after the viva is done changes nothing', () => {
  const { state } = drive(chapter, j('solid', 5));
  assert.equal(state.done, true);
  const before = JSON.stringify(state);
  assert.equal(step(chapter, state, j('missing')).kind, 'finish');
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'finish');
  assert.equal(JSON.stringify(state), before);
});

test('nothing answered: zero scores, no stuck point, only the root has a depth', () => {
  const r = report(chapter, newState(chapter));
  assert.equal(r.concept, 0);
  assert.equal(r.words, 0);
  assert.equal(r.stuck, null);
  assert.ok(r.chain.every((c) => c.status === 'not_reached'));
  assert.deepEqual(r.chain.filter((c) => c.depth !== null).map((c) => c.id), ['photosynthesis']);
});

test('all "pata nahi": every concept missing, words score not driven by non-answers, stuck at the deepest', () => {
  const { state, asked } = drive(chapter, j('dont_know', 5));
  assert.equal(state.done, true);
  assert.equal(asked.length, chapter.nodes.length, 'each concept asked once, explain only');
  const r = report(chapter, state);
  assert.equal(r.concept, 0);
  assert.equal(r.words, 0, '"pata nahi" is not own words');
  assert.equal(state.depth[r.stuck.id], 2);
  assert.ok(r.chain.every((c) => c.status === 'missing'));
});

test('read-backs and redirects share the retry budget, which resets after an answer', () => {
  const state = newState(chapter);
  assert.equal(step(chapter, state, j('off_topic')).kind, 'redirect');
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'readback');
  assert.equal(step(chapter, state, j('off_topic')).kind, 'next'); // third strike counts as missing
  assert.equal(state.status.photosynthesis.explain, 'missing');
  assert.equal(state.status.photosynthesis.words.length, 0, 'a non-answer adds no own-words score');
  assert.equal(state.retries, 0);
  assert.equal(step(chapter, state, j('unclear', 1, false)).kind, 'readback');
});

test('heard clearly but unclear is a read-back; an unknown assessment counts as missing', () => {
  const state = newState(chapter);
  assert.equal(step(chapter, state, { heard_clearly: true, assessment: 'unclear' }).kind, 'readback');
  const s2 = newState(chapter);
  assert.equal(step(chapter, s2, { heard_clearly: true, assessment: 'brilliant', words_score: 9 }).kind, 'next');
  assert.equal(s2.status.photosynthesis.final, 'missing');
});

test('a missing or empty judgement is treated as a mishear, not a crash', () => {
  const state = newState(chapter);
  assert.equal(step(chapter, state, null).kind, 'readback');
  assert.equal(step(chapter, state, {}).kind, 'readback');
});

test('words score is clamped to 1-5 and ignores non-numbers', () => {
  const state = newState(chapter);
  step(chapter, state, { heard_clearly: true, assessment: 'shaky', words_score: 99 });
  assert.deepEqual(state.status.photosynthesis.words, [5]);
  const s2 = newState(chapter);
  step(chapter, s2, { heard_clearly: true, assessment: 'shaky', words_score: 'lots' });
  assert.deepEqual(s2.status.photosynthesis.words, []);
});

test('examiner lines: read-back quotes the transcript in the session language, never the model; redirect repeats the question', () => {
  const state = newState(chapter);
  const q = currentQuestion(chapter, state);
  const judged = { readback_say: 'Maine suna: x.' }; // model text is ignored
  assert.equal(examinerLine(chapter, state, { kind: 'readback' }, judged, 'sunlight and water'), 'I heard: "sunlight and water". Could you say that again?');
  assert.match(examinerLine(chapter, state, { kind: 'readback' }, judged, ''), /couldn't hear/);
  assert.ok(examinerLine(chapter, state, { kind: 'redirect' }, {}).endsWith(q));
  assert.equal(examinerLine(chapter, state, { kind: 'next', transition: 'nope' }, { ack: '  ' }), q);
  assert.equal(examinerLine(chapter, state, { kind: 'next', transition: 'nope' }, { assessment: 'solid', ack: 'Bilkul sahi!' }), `Okay. ${q}`);

  const hi = newState(chapter, 'hi');
  const qh = currentQuestion(chapter, hi);
  assert.match(qh, /^[^A-Za-z]+$/, 'Hindi question has no Latin script');
  assert.equal(examinerLine(chapter, hi, { kind: 'next', transition: 'apply' }, { assessment: 'dont_know' }), `कोई बात नहीं। अब एक स्थिति के बारे में सोचिए। ${qh}`);
  assert.match(examinerLine(chapter, hi, { kind: 'readback' }, {}, 'x'), /सुनाई नहीं दिया/);
});

test('every content line follows the language rules: Hindi has no Latin-script words, no gendered examiner verbs', () => {
  const hiLines = [chapter.hi.opening, ...chapter.nodes.flatMap((n) => [n.hi.explain_q, n.hi.apply_probe])];
  for (const l of hiLines) {
    assert.doesNotMatch(l, /[A-Za-z]{3,}/, l);
    assert.doesNotMatch(l, /(रहा|रही) (हूँ|हूं)|सकता हूँ|सकती हूँ/, l);
  }
  for (const n of chapter.nodes) assert.doesNotMatch(`${n.explain_q} ${n.apply_probe}`, /\b(batao|karo|kya|hai|mein|kaise)\b/i, n.id);
});

test('same answers give the same path (deterministic), via the keyword judge', () => {
  const answers = ['plants sunlight aur carbon dioxide aur water se glucose banate hain', 'pata nahi', 'chlorophyll light energy absorb karta hai', 'pata nahi', 'pata nahi', 'pata nahi', 'pata nahi', 'pata nahi', 'pata nahi', 'pata nahi'];
  const runOnce = () => {
    const state = newState(chapter);
    const path = [];
    for (const a of answers) {
      if (state.done) break;
      const n = chapter.nodes.find((x) => x.id === state.cur.id);
      path.push(`${n.id}/${state.cur.phase}:${step(chapter, state, mockJudge(n, a)).kind}`);
    }
    return { path, rep: report(chapter, state) };
  };
  assert.deepEqual(runOnce(), runOnce());
});

test('state survives a JSON round trip (as stored in SQLite) mid-viva', () => {
  let state = newState(chapter);
  step(chapter, state, j('missing'));
  state = JSON.parse(JSON.stringify(state));
  assert.equal(step(chapter, state, j('solid')).kind, 'next');
  assert.deepEqual(state.cur, { id: 'light_chlorophyll', phase: 'apply' });
});

test('keyword-fallback "missing" asks again instead of descending, within the retry budget', () => {
  const state = newState(chapter);
  const fb = (a) => ({ ...j(a), source: 'fallback' });
  assert.equal(step(chapter, state, fb('missing')).kind, 'readback');
  assert.equal(step(chapter, state, fb('shaky')).kind, 'readback');
  assert.deepEqual(state.cur, { id: 'photosynthesis', phase: 'explain' }); // no descent yet
  const third = step(chapter, state, fb('missing')); // budget spent: now it counts
  assert.notEqual(third.kind, 'readback');
  assert.notDeepEqual(state.cur, { id: 'photosynthesis', phase: 'explain' });
});

test('keyword-fallback "solid" and a real model "missing" are taken as given', () => {
  const s1 = newState(chapter);
  assert.equal(step(chapter, s1, { ...j('solid'), source: 'fallback' }).kind, 'next');
  const s2 = newState(chapter);
  assert.notEqual(step(chapter, s2, { ...j('missing'), source: 'groq' }).kind, 'readback');
});

test('uncertain verdict (two judges disagree) probes instead of descending, then scores', () => {
  const state = newState(chapter);
  const unsure = { ...j('missing'), uncertain: true };
  assert.equal(step(chapter, state, unsure).kind, 'probe');
  assert.equal(examinerLine(chapter, state, { kind: 'probe' }, unsure), 'Can you explain that a little more, in your own words?');
  assert.equal(step(chapter, state, unsure).kind, 'probe');
  assert.deepEqual(state.cur, { id: 'photosynthesis', phase: 'explain' }); // still on the same question
  assert.equal(step(chapter, state, unsure).kind, 'next'); // retry budget spent: the verdict stands
});

test('a solid overview concept does not mark its sections known: the viva moves on to ask them', () => {
  const ch = mk('ov', [['root', ['a', 'b']], ['a', ['a1']], ['a1', []], ['b', []]]);
  ch.nodes[0].overview = true;
  const state = newState(ch);
  step(ch, state, j('solid'));
  const r = step(ch, state, j('solid'));
  assert.equal(r.transition, 'sibling', 'moving on, not going back');
  assert.deepEqual(state.cur, { id: 'a', phase: 'explain' });
  const { asked } = drive(ch, j('solid'));
  assert.deepEqual(asked, ['root/explain', 'root/apply', 'a/explain', 'a/apply', 'b/explain', 'b/apply']);
  // A concept that is not an overview still marks what it is built on as known.
  const { state: done } = drive(ch, j('solid'));
  assert.equal(done.status.a1.final, 'assumed');
  // A weak overview still goes back.
  const weak = newState(ch);
  assert.equal(step(ch, weak, j('missing')).transition, 'descend');
});

test('Life Processes: two good answers on the opening do not report the whole chapter as known', () => {
  const lp = JSON.parse(readFileSync(new URL('../content/life_processes.json', import.meta.url)));
  validateChapter(lp);
  const state = newState(lp);
  step(lp, state, j('solid'));
  assert.equal(step(lp, state, j('solid')).kind, 'next');
  const { state: end, asked } = drive(lp, j('solid'));
  assert.equal(end.done, true);
  assert.ok(asked.length <= MAX_ANSWERS, `${asked.length} answers`);
  for (const section of lp.nodes[0].prereqs) assert.equal(end.status[section].final, 'solid', section);
  // Every concept is reachable from the root.
  const seen = new Set();
  const walk = (id) => { if (seen.has(id)) return; seen.add(id); for (const p of lp.nodes.find((n) => n.id === id).prereqs) walk(p); };
  walk(lp.root);
  assert.equal(seen.size, lp.nodes.length);
});
