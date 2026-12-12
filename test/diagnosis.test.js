// Diagnosis flow in the engine: named misconception -> authored probe -> confirm or clear -> resume.
// Uses the real Electricity chapter and bank; judgements are scripted, so no keys and no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newState, step, report, examinerLine, currentQuestion, MAX_PROBES } from '../server/viva.js';
import { loadBank, validateBank, Bank } from '../server/misconceptions.js';
import { debriefLine } from '../server/examiner.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const load = () => {
  const chapter = JSON.parse(readFileSync(new URL('../content/electricity.json', import.meta.url)));
  chapter.bank = loadBank(ROOT, chapter);
  return chapter;
};
const USED_UP = 'elec.circuit.current_used_up';
const j = (assessment, extra = {}) => ({ heard_clearly: true, assessment, words_score: 3, evidence: assessment, confidence: 'high', misconception_id: 'none', ...extra });
const named = (assessment, id, quote = 'current kha leta hai') => j(assessment, { misconception_id: id, evidence_quote: quote });

test('bank loads and pools a concept with its prerequisites', () => {
  const chapter = load();
  assert.equal(chapter.bank.size, 35);
  const pool = chapter.bank.pool('circuit');
  assert.ok(pool.length > 5 && pool.length <= 60);
  assert.equal(pool[0].concept, 'circuit');
  assert.deepEqual(Object.keys(pool[0]).sort(), ['concept', 'id', 'phrasings', 'statement']);
  assert.ok(pool.some((c) => c.concept === 'ohms_law'), 'prerequisite candidates included');
  assert.deepEqual(chapter.bank.pool('nope'), []);
});

test('a chapter without a bank file gets an empty bank and no diagnosis', () => {
  const chapter = JSON.parse(readFileSync(new URL('../content/photosynthesis.json', import.meta.url)));
  chapter.bank = loadBank(ROOT, chapter);
  assert.equal(chapter.bank.size, 0);
  const state = newState(chapter);
  assert.equal(step(chapter, state, named('missing', 'anything')).kind, 'next');
  assert.deepEqual(report(chapter, state).misconceptions, []);
});

test('validateBank rejects broken content at boot', () => {
  const chapter = load();
  const good = JSON.parse(readFileSync(new URL('../content/misconceptions/electricity.json', import.meta.url)));
  const bad = structuredClone(good);
  bad.items[1].id = bad.items[0].id;
  bad.items[2].concept = 'nope';
  delete bad.items[3].fix.en;
  assert.throws(() => validateBank(bad, chapter), /duplicate id.*unknown concept.*fix\.en missing/s);
});

test('named misconception: probe asked once, then the viva resumes where it was', () => {
  const chapter = load();
  const state = newState(chapter);
  const r1 = step(chapter, state, named('missing', USED_UP));
  assert.equal(r1.kind, 'diagnose');
  assert.deepEqual(state.probe, { id: USED_UP });
  const probeQ = chapter.bank.get(USED_UP).probe.en;
  assert.equal(currentQuestion(chapter, state), probeQ);
  assert.equal(examinerLine(chapter, state, r1, j('missing')), `Okay. One quick question on that. ${probeQ}`);
  const cur = { ...state.cur }; // the concept flow already moved on (missing -> descend)

  const r2 = step(chapter, state, named('missing', USED_UP, 'less than 0.5'));
  assert.deepEqual(r2, { kind: 'next', transition: 'resume' });
  assert.equal(state.probe, null);
  assert.deepEqual(state.cur, cur, 'resumes the main flow, not the probed concept');
  assert.equal(state.answers, 2, 'a probe answer uses viva time');
  assert.match(examinerLine(chapter, state, r2, j('missing')), /^Okay\. Now, back to the main questions\. /);

  const m = report(chapter, state).misconceptions;
  assert.equal(m.length, 1);
  assert.equal(m[0].status, 'confirmed');
  assert.equal(m[0].quote, 'current kha leta hai');
  assert.equal(m[0].probe_quote, 'less than 0.5');
  assert.match(m[0].fix, /energy, not current/);
});

test('probe outcome: only the same wrong idea confirms; unrelated, unsure or fallback answers stay unresolved', () => {
  const cases = [
    ['solid', j('solid'), 'cleared'],
    ['dont_know', j('dont_know'), 'suspected'],
    ['wrong for another reason', j('shaky'), 'suspected'],
    ['same wrong idea, quoted', named('shaky', USED_UP, 'pehle wala zyada dikhayega'), 'confirmed'],
    ['keyword fallback', { ...named('missing', USED_UP, 'kam'), source: 'fallback' }, 'suspected'],
    ['judges disagree', { ...named('missing', USED_UP, 'kam'), uncertain: true }, 'suspected'],
    ['fallback solid', { ...j('solid'), source: 'mock' }, 'suspected'],
  ];
  for (const [label, probeAnswer, status] of cases) {
    const chapter = load();
    const state = newState(chapter);
    step(chapter, state, named('shaky', USED_UP));
    step(chapter, state, probeAnswer);
    assert.equal(report(chapter, state).misconceptions[0].status, status, label);
  }
});

test('an unclear probe answer gets a read-back first, within the retry budget', () => {
  const chapter = load();
  const state = newState(chapter);
  step(chapter, state, named('missing', USED_UP));
  assert.equal(step(chapter, state, { heard_clearly: false, assessment: 'unclear', words_score: 1, evidence: '' }).kind, 'readback');
  assert.ok(state.probe, 'still probing');
});

test('low confidence, uncertain, unknown id, or a repeat never triggers a probe', () => {
  const cases = [
    { ...named('missing', USED_UP), confidence: 'low' },
    { ...named('missing', USED_UP), uncertain: true },
    named('missing', 'elec.made.up'),
    j('dont_know', { misconception_id: USED_UP }),
  ];
  for (const judgement of cases) {
    const chapter = load();
    const state = newState(chapter);
    const kind = step(chapter, state, judgement).kind;
    assert.notEqual(kind, 'diagnose', JSON.stringify(judgement));
    assert.equal(state.probe, null);
  }
  const chapter = load();
  const state = newState(chapter);
  step(chapter, state, named('shaky', USED_UP)); // explain: probe
  step(chapter, state, j('solid')); // probe answer: cleared
  assert.notEqual(step(chapter, state, named('missing', USED_UP)).kind, 'diagnose', 'same wrong idea is probed once');
});

test(`at most ${MAX_PROBES} probes per viva; extra wrong ideas are still recorded as suspected`, () => {
  const chapter = load();
  const state = newState(chapter);
  const ids = [...chapter.bank.byId.keys()];
  let probes = 0;
  for (let i = 0; i < 8 && !state.done; i += 1) {
    if (state.probe) {
      step(chapter, state, j('missing'));
      continue;
    }
    const kind = step(chapter, state, named('missing', ids[i])).kind;
    if (kind === 'diagnose') probes += 1;
  }
  assert.equal(probes, MAX_PROBES);
  assert.ok(Object.keys(state.misconceptions).length > MAX_PROBES);
});

test('novel wrong ideas are kept for the teacher, never probed', () => {
  const chapter = load();
  const state = newState(chapter);
  const r = step(chapter, state, j('missing', { misconception_id: 'novel', evidence_quote: 'battery mein bijli bhari hoti hai', missing_idea: 'closed loop' }));
  assert.notEqual(r.kind, 'diagnose');
  assert.deepEqual(report(chapter, state).novel, [{ concept: 'circuit', quote: 'battery mein bijli bhari hoti hai', missing_idea: 'closed loop' }]);
});

test('Hindi session: probe, statement and fix come back in Hindi', () => {
  const chapter = load();
  const state = newState(chapter, 'hi');
  const r = step(chapter, state, named('missing', USED_UP));
  assert.match(examinerLine(chapter, state, r, j('missing')), /^ठीक है। इसी पर एक छोटा सवाल। .*एमीटर/);
  step(chapter, state, j('missing'));
  const m = report(chapter, state).misconceptions[0];
  assert.match(m.statement, /[ऀ-ॿ]/);
  assert.match(m.fix, /[ऀ-ॿ]/);
});

test('debrief speaks the confirmed wrong idea and its authored fix, with no model call', async () => {
  const chapter = load();
  const state = newState(chapter);
  step(chapter, state, named('missing', USED_UP));
  step(chapter, state, named('missing', USED_UP, 'bulb current kha leta hai'));
  const line = await debriefLine(chapter, report(chapter, state), 'en');
  assert.match(line, /Your answers suggested this idea: Current gets used up in the bulb.*The bulb uses energy, not current/);
});

test('sessions saved before diagnosis existed still load and report', () => {
  const chapter = load();
  const state = newState(chapter);
  for (const k of ['misconceptions', 'novel', 'probe', 'probes']) delete state[k];
  assert.equal(step(chapter, state, named('missing', USED_UP)).kind, 'diagnose');
  assert.equal(report(chapter, state).misconceptions.length, 1);
  assert.ok(new Bank({ id: 'x', nodes: [] }).pool('y').length === 0);
});

test('spoken score names how many ideas it covers; no ideas checked means no score', async () => {
  const chapter = load();
  const line = await debriefLine(chapter, { concept: 5, words: 4, checked: 3, misconceptions: [], stuck: null }, 'en');
  assert.match(line, /On the 3 ideas checked, your understanding score is 5 out of 10/);
  const one = await debriefLine(chapter, { concept: 10, words: 4, checked: 1, misconceptions: [], stuck: null }, 'en');
  assert.match(one, /On the 1 idea checked,/);
  for (const lang of ['en', 'hi', 'bn', 'mr', 'te', 'ta', 'gu', 'kn', 'ml', 'or', 'pa']) {
    const none = await debriefLine(chapter, { concept: 0, words: 0, checked: 0, misconceptions: [], stuck: null }, lang);
    assert.doesNotMatch(none, /10/, `${lang}: no score out of 10 when nothing was checked`);
    const some = await debriefLine(chapter, { concept: 5, words: 4, checked: 3, misconceptions: [], stuck: null }, lang);
    assert.match(some, /3/, `${lang}: says how many ideas were checked`);
  }
});

test('report carries the authored revision step for the stuck concept (content, never the model)', () => {
  const chapter = load();
  const state = newState(chapter);
  for (let i = 0; i < 4; i++) step(chapter, state, j('missing'));
  const rep = report(chapter, state);
  assert.ok(rep.stuck, 'a stuck concept after missing answers');
  const n = chapter.nodes.find((x) => x.id === rep.stuck.id);
  assert.equal(rep.stuck.revise, n.revise ?? null);
});
