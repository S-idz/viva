// The viva engine. Pure functions over a plain state object, so it is testable without keys.
// The model only judges an answer; the route through the concept graph is decided here.
//
// Each concept is asked twice: "explain" (say it in your words) and "apply" (use it in a new situation).
// explain missing           -> concept missing, descend into its prerequisites
// explain ok, apply missing -> concept shaky ("can say it, can't use it"), descend
// both ok                   -> concept solid, prerequisites counted as solid without asking
// The stuck point is the deepest missing concept.
//
// Diagnosis (chapters with a misconception bank, judged by the AI service): when the judge names a known
// wrong idea with evidence, the examiner asks that idea's discriminating probe once, then resumes. The
// probe answer confirms the wrong idea (shaky/missing) or clears it (solid). Probes are authored content,
// never model-written, and capped per viva so diagnosis cannot eat the student's time.

import { LANGS, lines, loc, pickLang } from './i18n.js';
import { text } from './misconceptions.js';

export const MAX_ANSWERS = Math.max(3, Number(process.env.VIVA_MAX_ANSWERS) || 18); // viva length: answers before the result screen
const MAX_RETRIES = 2; // read-backs or redirects on one question before we count it as missing
export const MAX_PROBES = 3; // misconception probes per viva
const MAX_NOVEL = 10; // unlisted wrong ideas kept for teacher review
const SUBSTANTIVE = new Set(['solid', 'shaky', 'missing']);

export function newState(chapter, lang = 'en') {
  return {
    chapter: chapter.id,
    lang: pickLang(lang),
    cur: { id: chapter.root, phase: 'explain' },
    stack: [],
    pending: {},
    status: {}, // id -> { explain, apply, final, words: [], evidence: [] }
    order: [], // concepts in the order they were finalised
    depth: { [chapter.root]: 0 },
    answers: 0,
    retries: 0,
    done: false,
    misconceptions: {}, // id -> { concept, status: suspected|confirmed|cleared, quote, probe_quote }
    novel: [], // wrong ideas the bank does not list: { concept, quote, missing_idea }
    probe: null, // { id } while a misconception probe is waiting for its answer
    probes: 0,
  };
}

function node(chapter, id) {
  const n = chapter.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`chapter ${chapter.id}: unknown concept "${id}"`);
  return n;
}
const OK = new Set(['solid', 'shaky']);
// Answers whose own-words score means something. "pata nahi" or an exhausted read-back is not an answer.
const WORDED = new Set(['solid', 'shaky', 'missing']);

// Throws on content that would crash the engine mid-viva: unknown root or prerequisite ids,
// duplicate ids, missing questions. Cycles are allowed (the engine never re-asks a concept).
export function validateChapter(chapter) {
  const problems = [];
  if (!chapter || typeof chapter.id !== 'string' || !Array.isArray(chapter.nodes)) throw new Error('chapter needs an id and a nodes array');
  const ids = new Set();
  for (const n of chapter.nodes) {
    if (typeof n?.id !== 'string') { problems.push('node without an id'); continue; }
    if (ids.has(n.id)) problems.push(`duplicate concept "${n.id}"`);
    ids.add(n.id);
    if (typeof n.explain_q !== 'string' || !n.explain_q) problems.push(`${n.id}: no explain_q`);
    if (typeof n.apply_probe !== 'string' || !n.apply_probe) problems.push(`${n.id}: no apply_probe`);
    if (!Array.isArray(n.prereqs)) problems.push(`${n.id}: prereqs is not an array`);
    // A translation block, if present, must be complete: a half-translated node would switch language mid-viva.
    for (const code of LANGS.slice(1)) {
      if (n[code]) for (const f of ['name', 'explain_q', 'apply_probe']) if (typeof n[code][f] !== 'string' || !n[code][f]) problems.push(`${n.id}: ${code}.${f} missing`);
    }
  }
  if (!ids.has(chapter.root)) problems.push(`root "${chapter.root}" is not a concept`);
  for (const n of chapter.nodes) for (const p of Array.isArray(n?.prereqs) ? n.prereqs : []) if (!ids.has(p)) problems.push(`${n.id}: unknown prerequisite "${p}"`);
  if (problems.length) throw new Error(`chapter ${chapter.id}: ${problems.join('; ')}`);
  return chapter;
}

// Languages a chapter can ask its questions in: English, plus each language whose block is on the
// chapter (title, opening) and on every concept. Anything less would fall back to English mid-viva.
export const questionLangs = (chapter) =>
  LANGS.filter((code) => code === 'en' || (chapter[code]?.opening && chapter.nodes.every((n) => n[code])));

// The chapter title in every language that has one, English under "en".
export const chapterTitles = (chapter) =>
  Object.fromEntries(LANGS.map((code) => [code, code === 'en' ? chapter.title : chapter[code]?.title]).filter(([, title]) => title));

export function currentQuestion(chapter, state) {
  const probing = state.probe && chapter.bank?.get(state.probe.id);
  if (probing) return text(probing, 'probe', state.lang);
  const n = node(chapter, state.cur.id);
  return loc(n, state.cur.phase === 'explain' ? 'explain_q' : 'apply_probe', state.lang);
}

// A concept's display name in the session's language.
export const conceptName = (chapter, id, lang) => loc(node(chapter, id), 'name', lang);

// judgement: { heard_clearly, assessment, words_score, evidence }
// returns { kind: 'readback'|'redirect'|'next'|'finish', transition }
export function step(chapter, state, judgement) {
  if (state.done) return { kind: 'finish' }; // a late or duplicate turn must not change a finished viva
  const { assessment } = judgement || {};
  judgement ||= {};

  // The model judge was down, so the keyword judge answered. Don't descend or mark shaky on its word;
  // ask again within the same retry budget. A keyword "solid" stands: wrongly passing costs less than wrongly failing.
  const unreliable = judgement.source === 'fallback' && (assessment === 'missing' || assessment === 'shaky');
  if (unreliable && state.retries < MAX_RETRIES) {
    state.retries += 1;
    return { kind: 'readback' };
  }

  // Two model judges disagreed on whether the idea is missing (ai/app/judge_graph.py): don't send the
  // student down on a coin flip. Ask them to say more, within the same retry budget.
  if (judgement.uncertain && state.retries < MAX_RETRIES) {
    state.retries += 1;
    return { kind: 'probe' };
  }

  if ((!judgement.heard_clearly || assessment === 'unclear' || assessment === 'off_topic') && state.retries < MAX_RETRIES) {
    state.retries += 1;
    return { kind: !judgement.heard_clearly || assessment === 'unclear' ? 'readback' : 'redirect' };
  }

  if (state.probe) return resolveProbe(chapter, state, judgement);

  state.answers += 1;
  state.retries = 0;
  const id = state.cur.id;
  const suspect = noteMisconception(chapter, state, judgement, id);
  const s = (state.status[id] ||= { explain: null, apply: null, final: null, words: [], evidence: [] });
  const a = OK.has(assessment) ? assessment : 'missing'; // dont_know, exhausted retries -> missing
  s[state.cur.phase] = a;
  if (judgement.evidence) s.evidence.push(judgement.evidence);
  if (state.cur.phase === 'explain' && WORDED.has(assessment) && Number.isFinite(judgement.words_score)) {
    s.words.push(Math.min(5, Math.max(1, Math.round(judgement.words_score))));
  }

  let transition = '';
  if (state.cur.phase === 'explain' && a !== 'missing') {
    state.cur = { id, phase: 'apply' };
    transition = 'apply';
  } else {
    s.final = finalOf(s);
    state.order.push(id);
    const n = node(chapter, id);
    // An overview concept's prerequisites are the sections it summarises, not ideas it is built on:
    // a solid overview does not mark them known, the viva moves on to ask them.
    if (s.final === 'solid' && !n.overview) {
      markAssumed(chapter, state, n);
    } else {
      const todo = n.prereqs.filter((p) => !state.status[p]);
      if (todo.length) {
        state.stack.push(id);
        state.pending[id] = todo;
        for (const p of todo) state.depth[p] = (state.depth[id] ?? 0) + 1;
        transition = s.final === 'solid' ? '' : 'descend';
      }
    }
    const next = popNext(state);
    if (!next) {
      state.done = true;
      return { kind: 'finish' };
    }
    if (!transition && next) transition = 'sibling';
    state.cur = { id: next, phase: 'explain' };
  }

  if (state.answers >= MAX_ANSWERS) {
    // Out of time halfway through a concept: it was explained but never applied, so it is shaky,
    // not "not reached" (which would drop the answer from the report).
    const cur = state.status[state.cur.id];
    if (cur && !cur.final) {
      cur.final = finalOf(cur);
      state.order.push(state.cur.id);
    }
    state.done = true;
    return { kind: 'finish' };
  }
  if (suspect && (state.probes ?? 0) < MAX_PROBES) {
    state.probe = { id: suspect };
    state.probes = (state.probes ?? 0) + 1;
    return { kind: 'diagnose', transition };
  }
  return { kind: 'next', transition };
}

// Records what the judge diagnosed. Returns the bank id worth probing, or null. A low-confidence or
// uncertain diagnosis is never recorded: we only act on wrong ideas the student's own words show.
function noteMisconception(chapter, state, judgement, conceptId) {
  const bank = chapter.bank;
  if (!bank?.size || !SUBSTANTIVE.has(judgement.assessment) || judgement.confidence === 'low' || judgement.uncertain) return null;
  state.misconceptions ??= {};
  state.novel ??= [];
  const id = judgement.misconception_id;
  if (id === 'novel') {
    if (judgement.evidence_quote && state.novel.length < MAX_NOVEL) {
      state.novel.push({ concept: conceptId, quote: judgement.evidence_quote, missing_idea: judgement.missing_idea || '' });
    }
    return null;
  }
  const m = bank.get(id);
  if (!m || state.misconceptions[id]) return null;
  state.misconceptions[id] = { concept: m.concept, status: 'suspected', quote: judgement.evidence_quote || '', probe_quote: '' };
  return id;
}

// The answer to a probe. Its verdict settles the wrong idea; the concept's own score was already recorded.
function resolveProbe(chapter, state, judgement) {
  const m = state.misconceptions?.[state.probe.id];
  const a = judgement.assessment;
  if (m) {
    // Confirmed only when a model judge sees the SAME wrong idea again, in the student's own quoted
    // words. Cleared only when a model judge finds the probe answered correctly. Anything else
    // ("pata nahi", an unrelated wrong answer, an exhausted read-back, a keyword fallback, two judges
    // disagreeing, a low-confidence verdict) leaves it unresolved: suspected, never confirmed or cleared.
    const reliable = !/mock|fallback|refusal|local/.test(judgement.source || '') && !judgement.uncertain && judgement.confidence !== 'low';
    const sameError = judgement.misconception_id === state.probe.id && !!judgement.evidence_quote;
    m.status = !reliable ? 'suspected'
      : a === 'solid' ? 'cleared'
      : (a === 'shaky' || a === 'missing') && sameError ? 'confirmed'
      : 'suspected';
    if (m.status === 'confirmed') m.probe_quote = judgement.evidence_quote || '';
  }
  state.probe = null;
  state.answers += 1;
  state.retries = 0;
  if (state.answers >= MAX_ANSWERS) {
    const cur = state.status[state.cur.id];
    if (cur && !cur.final) {
      cur.final = finalOf(cur);
      state.order.push(state.cur.id);
    }
    state.done = true;
    return { kind: 'finish' };
  }
  return { kind: 'next', transition: 'resume' };
}

function finalOf(s) {
  if (s.explain === 'missing') return 'missing';
  if (s.explain === 'solid' && s.apply === 'solid') return 'solid';
  if (s.apply === 'missing' && s.explain !== 'solid') return 'missing';
  return 'shaky';
}

function markAssumed(chapter, state, n) {
  for (const p of n.prereqs) {
    if (state.status[p]) continue;
    state.status[p] = { explain: null, apply: null, final: 'assumed', words: [], evidence: [] };
    state.depth[p] = (state.depth[n.id] ?? 0) + 1;
    markAssumed(chapter, state, node(chapter, p));
  }
}

function popNext(state) {
  while (state.stack.length) {
    const top = state.stack[state.stack.length - 1];
    const list = state.pending[top];
    while (list.length) {
      const next = list.shift();
      if (!state.status[next]) return next;
    }
    state.stack.pop();
  }
  return null;
}

export function report(chapter, state) {
  const visited = Object.entries(state.status);
  const value = { solid: 1, assumed: 1, shaky: 0.5, missing: 0 };
  const finals = visited.filter(([, s]) => s.final);
  // Only concepts the student actually answered count. A prerequisite skipped because the answer above
  // it was strong ("assumed") is not evidence, so it is neither in the score nor shown as Strong.
  const checked = finals.filter(([, s]) => s.final !== 'assumed');
  const concept = checked.length ? (checked.reduce((t, [, s]) => t + value[s.final], 0) / checked.length) * 10 : 0;
  const words = visited.flatMap(([, s]) => s.words);
  const wordsScore = words.length ? ((words.reduce((a, b) => a + b, 0) / words.length - 1) / 4) * 10 : 0;

  const byDepth = (f) =>
    finals.filter(([, s]) => s.final === f).sort((a, b) => (state.depth[b[0]] ?? 0) - (state.depth[a[0]] ?? 0));
  const stuck = byDepth('missing')[0]?.[0] ?? byDepth('shaky')[0]?.[0] ?? null;

  return {
    concept: Math.round(concept),
    words: Math.round(wordsScore),
    checked: checked.length, // concepts the score is based on (0 = not enough evidence)
    // revise: the authored revision step for the stuck concept (content only, never the model), or null.
    stuck: stuck ? { id: stuck, name: conceptName(chapter, stuck, state.lang), revise: loc(node(chapter, stuck), 'revise', state.lang) || null } : null,
    misconceptions: misconceptionReport(chapter, state),
    novel: state.novel ?? [],
    chain: chapter.nodes.map((n) => ({
      id: n.id,
      name: loc(n, 'name', state.lang),
      depth: state.depth[n.id] ?? null,
      status: state.status[n.id]?.final ?? 'not_reached',
      evidence: state.status[n.id]?.evidence ?? [],
    })),
  };
}

const RANK = { confirmed: 0, suspected: 1, cleared: 2 };

// Named wrong ideas for the report, most certain first. Statement and fix are authored bank text.
function misconceptionReport(chapter, state) {
  const bank = chapter.bank;
  if (!bank) return [];
  return Object.entries(state.misconceptions ?? {})
    .map(([id, m]) => [bank.get(id), m])
    .filter(([e]) => e)
    .map(([e, m]) => ({
      id: e.id,
      concept: e.concept,
      concept_name: conceptName(chapter, e.concept, state.lang),
      status: m.status,
      statement: text(e, 'statement', state.lang),
      quote: m.quote,
      probe_quote: m.probe_quote,
      fix: text(e, 'fix', state.lang),
    }))
    .sort((a, b) => RANK[a.status] - RANK[b.status]);
}

// The examiner's next line. Acknowledgements and read-backs come from code, never from the model,
// so they are always in the session's language and never hint whether the answer was right.
export function examinerLine(chapter, state, result, judgement, transcript = '') {
  const L = lines(state.lang);
  if (result.kind === 'readback') {
    const t = String(transcript).trim().replace(/\s+/g, ' ');
    return t.split(' ').length >= 2 ? L.readbackHeard(t.length > 80 ? `${t.slice(0, 80)}...` : t) : L.readbackNothing;
  }
  if (result.kind === 'redirect') return `${L.redirect} ${currentQuestion(chapter, state)}`;
  if (result.kind === 'probe') return L.probe;
  if (result.kind === 'diagnose') return [L.ack, L.probeIntro, currentQuestion(chapter, state)].join(' ');
  const ack = judgement.assessment === 'dont_know' ? L.ackDontKnow : judgement.assessment ? L.ack : '';
  const t = L.transitions[result.transition] || '';
  return [ack, t, currentQuestion(chapter, state)].filter(Boolean).join(' ');
}
