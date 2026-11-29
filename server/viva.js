// The viva engine. Pure functions over a plain state object, so it is testable without keys.
// The model only judges an answer; the route through the concept graph is decided here.
//
// Each concept is asked twice: "explain" (say it in your words) and "apply" (use it in a new situation).
// explain missing           -> concept missing, descend into its prerequisites
// explain ok, apply missing -> concept shaky ("can say it, can't use it"), descend
// both ok                   -> concept solid, prerequisites counted as solid without asking
// The stuck point is the deepest missing concept.

export const MAX_ANSWERS = 18;
const MAX_RETRIES = 2; // read-backs or redirects on one question before we count it as missing

export function newState(chapter) {
  return {
    chapter: chapter.id,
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

const node = (chapter, id) => chapter.nodes.find((n) => n.id === id);
const OK = new Set(['solid', 'shaky']);

export function currentQuestion(chapter, state) {
  const n = node(chapter, state.cur.id);
  return state.cur.phase === 'explain' ? n.explain_q : n.apply_probe;
}

// judgement: { heard_clearly, assessment, words_score, evidence }
// returns { kind: 'readback'|'redirect'|'next'|'finish', transition }
export function step(chapter, state, judgement) {
  const { assessment } = judgement;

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
  if (state.cur.phase === 'explain' && Number.isFinite(judgement.words_score)) {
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
    stuck: stuck ? { id: stuck, name: node(chapter, stuck).name } : null,
    chain: chapter.nodes.map((n) => ({
      id: n.id,
      name: n.name,
      depth: state.depth[n.id] ?? null,
      status: state.status[n.id]?.final ?? 'not_reached',
      evidence: state.status[n.id]?.evidence ?? [],
    })),
  };
}

const TRANSITIONS = {
  apply: 'Ab ek situation socho.',
  descend: 'Chalo, ek chhoti cheez pehle dekhte hain.',
  sibling: 'Ab agla sawaal.',
};

export function examinerLine(chapter, state, result, judgement) {
  if (result.kind === 'readback') return judgement.readback_say || 'Mujhe theek se sunai nahi diya. Ek baar phir bolo?';
  if (result.kind === 'redirect') return `Chalo wapas sawaal par aate hain. ${currentQuestion(chapter, state)}`;
  const ack = (judgement.ack || '').trim();
  const t = TRANSITIONS[result.transition] || '';
  return [ack, t, currentQuestion(chapter, state)].filter(Boolean).join(' ');
}
