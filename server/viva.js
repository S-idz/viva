// The viva engine. Pure functions over a plain state object, so it is testable without keys.
// The model only judges an answer; the route through the concept graph is decided here.
//
// Each concept is asked twice: "explain" (say it in your words) and "apply" (use it in a new situation).
// explain missing           -> concept missing, descend into its prerequisites
// explain ok, apply missing -> concept shaky ("can say it, can't use it"), descend
// both ok                   -> concept solid, prerequisites counted as solid without asking
// The stuck point is the deepest missing concept.

import { lines, loc, pickLang } from './i18n.js';

export const MAX_ANSWERS = Math.max(3, Number(process.env.VIVA_MAX_ANSWERS) || 18); // viva length: answers before the result screen
const MAX_RETRIES = 2; // read-backs or redirects on one question before we count it as missing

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
    // A Hindi block, if present, must be complete: a half-translated node would switch language mid-viva.
    if (n.hi) for (const f of ['name', 'explain_q', 'apply_probe']) if (typeof n.hi[f] !== 'string' || !n.hi[f]) problems.push(`${n.id}: hi.${f} missing`);
  }
  if (!ids.has(chapter.root)) problems.push(`root "${chapter.root}" is not a concept`);
  for (const n of chapter.nodes) for (const p of Array.isArray(n?.prereqs) ? n.prereqs : []) if (!ids.has(p)) problems.push(`${n.id}: unknown prerequisite "${p}"`);
  if (problems.length) throw new Error(`chapter ${chapter.id}: ${problems.join('; ')}`);
  return chapter;
}

export function currentQuestion(chapter, state) {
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

  state.answers += 1;
  state.retries = 0;
  const id = state.cur.id;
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
    if (s.final === 'solid') {
      markAssumed(chapter, state, n);
    } else {
      const todo = n.prereqs.filter((p) => !state.status[p]);
      if (todo.length) {
        state.stack.push(id);
        state.pending[id] = todo;
        for (const p of todo) state.depth[p] = (state.depth[id] ?? 0) + 1;
        transition = 'descend';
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
  return { kind: 'next', transition };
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
  const concept = finals.length ? (finals.reduce((t, [, s]) => t + value[s.final], 0) / finals.length) * 10 : 0;
  const words = visited.flatMap(([, s]) => s.words);
  const wordsScore = words.length ? ((words.reduce((a, b) => a + b, 0) / words.length - 1) / 4) * 10 : 0;

  const byDepth = (f) =>
    finals.filter(([, s]) => s.final === f).sort((a, b) => (state.depth[b[0]] ?? 0) - (state.depth[a[0]] ?? 0));
  const stuck = byDepth('missing')[0]?.[0] ?? byDepth('shaky')[0]?.[0] ?? null;

  return {
    concept: Math.round(concept),
    words: Math.round(wordsScore),
    stuck: stuck ? { id: stuck, name: conceptName(chapter, stuck, state.lang) } : null,
    chain: chapter.nodes.map((n) => ({
      id: n.id,
      name: loc(n, 'name', state.lang),
      depth: state.depth[n.id] ?? null,
      status: state.status[n.id]?.final ?? 'not_reached',
      evidence: state.status[n.id]?.evidence ?? [],
    })),
  };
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
  const ack = judgement.assessment === 'dont_know' ? L.ackDontKnow : judgement.assessment ? L.ack : '';
  const t = L.transitions[result.transition] || '';
  return [ack, t, currentQuestion(chapter, state)].filter(Boolean).join(' ');
}
