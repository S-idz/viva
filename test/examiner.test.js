// Judge tests: parsing, validation, retry, timeout fallback, keyword judge. No network, no keys.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { judge, mockJudge, parseJudgement, validateJudgement, buildUser, SYSTEM, _internals } from '../server/examiner.js';

const chapter = JSON.parse(readFileSync(new URL('../content/photosynthesis.json', import.meta.url)));
const node = (id) => chapter.nodes.find((n) => n.id === id);
const root = node('photosynthesis');
const turn = (transcript, id = 'photosynthesis', phase = 'explain') => ({ chapter, node: node(id), phase, question: node(id).explain_q, transcript, recent: [] });
const verdict = { heard_clearly: true, assessment: 'solid', words_score: 4, evidence: 'said sunlight and water make glucose', ack: 'Theek hai.', readback_say: '' };
const groqReply = (content, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }], usage: { prompt_tokens: 700, completion_tokens: 90 } } : { error: content }), { status });

const saved = { fetch: globalThis.fetch, warn: console.warn, groq: process.env.GROQ_API_KEY, claude: process.env.ANTHROPIC_API_KEY };
const restore = (k, v) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
let calls;
beforeEach(() => {
  calls = 0;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.GROQ_API_KEY = 'test-key';
  console.warn = () => {};
});
afterEach(() => {
  globalThis.fetch = saved.fetch;
  console.warn = saved.warn;
  restore('GROQ_API_KEY', saved.groq);
  restore('ANTHROPIC_API_KEY', saved.claude);
  _internals.setAnthropicClient(undefined);
});
const mockFetch = (...replies) => {
  globalThis.fetch = async () => {
    const r = replies[Math.min(calls++, replies.length - 1)];
    return typeof r === 'function' ? r() : r;
  };
};

test('parseJudgement: bare, fenced and prose-wrapped JSON; junk is null', () => {
  assert.equal(parseJudgement(JSON.stringify(verdict)).assessment, 'solid');
  assert.equal(parseJudgement('```json\n{"assessment":"shaky"}\n```').assessment, 'shaky');
  assert.equal(parseJudgement('Here you go: {"assessment":"missing"} hope it helps').assessment, 'missing');
  assert.equal(parseJudgement('{"assessment": "solid"'), null);
  assert.equal(parseJudgement(''), null);
  assert.equal(parseJudgement(undefined), null);
});

test('validateJudgement: clamps, coerces, enforces consistency', () => {
  const v = validateJudgement({ ...verdict, words_score: '9', assessment: ' Solid ' });
  assert.equal(v.words_score, 5);
  assert.equal(v.assessment, 'solid');
  assert.equal(validateJudgement({ ...verdict, words_score: 0 }).words_score, 1);
  assert.equal(validateJudgement({ ...verdict, words_score: 'x' }).words_score, 3);
  assert.equal(validateJudgement({ ...verdict, assessment: 'excellent' }), null);
  assert.equal(validateJudgement([verdict]), null);
  assert.equal(validateJudgement(null), null);
  // not heard -> unclear, and readback only then
  const nh = validateJudgement({ ...verdict, heard_clearly: false, readback_say: 'Maine suna: x. Phir bolo.' });
  assert.equal(nh.assessment, 'unclear');
  assert.equal(nh.readback_say, 'Maine suna: x. Phir bolo.');
  assert.equal(validateJudgement({ ...verdict, readback_say: 'stray' }).readback_say, '');
  assert.equal(validateJudgement({ ...verdict, heard_clearly: 'false' }).heard_clearly, false);
  assert.equal(validateJudgement({ ...verdict, assessment: 'unclear' }).heard_clearly, false);
});

test('validateJudgement: an ack that grades or praises is replaced with a neutral one', () => {
  assert.equal(validateJudgement({ ...verdict, ack: 'Bilkul sahi!' }).ack, 'Theek hai.');
  assert.equal(validateJudgement({ ...verdict, ack: 'Great answer' }).ack, 'Theek hai.');
  assert.equal(validateJudgement({ ...verdict, ack: '' }).ack, 'Theek hai.');
  assert.equal(validateJudgement({ ...verdict, ack: 'Achha, samjha.' }).ack, 'Achha, samjha.');
});

test('prompt: static system first, per-turn data only in the user message', () => {
  assert.ok(!SYSTEM.includes('${'));
  assert.ok(!SYSTEM.includes(root.core));
  const u = buildUser({ node: root, phase: 'apply', question: 'Q?', transcript: 'abc', recent: [1, 2, 3, 4].map((i) => ({ role: 'student', text: `t${i} ${'x'.repeat(300)}` })) });
  assert.match(u, /Core: Green plants/);
  assert.match(u, /Type: apply/);
  assert.ok(!u.includes('t1 ') && !u.includes('t2 ') && u.includes('t3 ') && u.includes('t4 '), 'keeps only the last two turns');
  assert.ok(u.length < 1200);
});

test('groq: a valid verdict comes back with source and usage', async () => {
  mockFetch(groqReply(JSON.stringify(verdict)));
  const j = await judge(turn('plants sunlight aur paani se glucose banate hain'));
  assert.equal(j.source, 'groq');
  assert.equal(j.assessment, 'solid');
  assert.equal(j.usage.prompt_tokens, 700);
  assert.equal(calls, 1);
});

test('groq: malformed once, then valid -> one retry', async () => {
  mockFetch(groqReply('{"assessment": "sol'), groqReply(JSON.stringify(verdict)));
  const j = await judge(turn('plants sunlight aur paani se glucose banate hain'));
  assert.equal(j.source, 'groq');
  assert.equal(calls, 2);
});

test('groq: malformed twice -> keyword fallback, never throws', async () => {
  mockFetch(groqReply(JSON.stringify({ ...verdict, assessment: 'great' })));
  const j = await judge(turn('plants sunlight, carbon dioxide aur water se glucose banate hain aur oxygen release karte hain'));
  assert.equal(j.source, 'fallback');
  assert.equal(j.assessment, 'solid');
  assert.equal(calls, 2);
});

test('groq: HTTP error and network error -> fallback', async () => {
  mockFetch(groqReply('boom', 500));
  assert.equal((await judge(turn('plant dhoop se khaana banata hai'))).source, 'fallback');
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal((await judge(turn('plant dhoop se khaana banata hai'))).source, 'fallback');
});

test('groq: 429 whose wait exceeds the budget falls back at once', async () => {
  mockFetch(new Response('Rate limit reached. Please try again in 9.5s.', { status: 429 }));
  const t0 = Date.now();
  const j = await judge(turn('plant dhoop se khaana banata hai'), { budgetMs: 2000 });
  assert.equal(j.source, 'fallback');
  assert.match(j.fallback_reason, /429/);
  assert.ok(Date.now() - t0 < 500);
  assert.equal(calls, 1);
});

test('timeout: a hung judge is aborted and the turn uses the keyword judge', async () => {
  let aborted = false;
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, rej) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        rej(signal.reason);
      });
    });
  const t0 = Date.now();
  const j = await judge(turn('plant dhoop se khaana banata hai'), { budgetMs: 80 });
  assert.equal(j.source, 'fallback');
  assert.match(j.fallback_reason, /timeout/);
  assert.ok(Date.now() - t0 < 1000);
  assert.ok(aborted, 'request was aborted');
});

test('local shortcuts: empty and a bare "pata nahi" skip the model', async () => {
  mockFetch(groqReply(JSON.stringify(verdict)));
  assert.equal((await judge(turn(''))).assessment, 'unclear');
  const dk = await judge(turn('pata nahi sir'));
  assert.equal(dk.assessment, 'dont_know');
  assert.equal(dk.source, 'local');
  assert.equal(calls, 0);
  // a long answer that starts with "pata nahi" still goes to the model
  await judge(turn('pata nahi sahi hai ya nahi, but plant sunlight aur paani se glucose banata hai'));
  assert.equal(calls, 1);
});

test('claude: structured output with cached system prompt; refusal -> keyword judge', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  let body, opts;
  _internals.setAnthropicClient({
    messages: {
      create: async (b, o) => {
        body = b;
        opts = o;
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(verdict) }], usage: { input_tokens: 80 } };
      },
    },
  });
  const j = await judge(turn('plant dhoop se khaana banata hai'));
  assert.equal(j.source, 'claude');
  assert.equal(body.system[0].cache_control.type, 'ephemeral');
  assert.equal(body.system[0].text, SYSTEM);
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.ok(opts.signal instanceof AbortSignal);

  _internals.setAnthropicClient({ messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } });
  assert.equal((await judge(turn('plant dhoop se khaana banata hai'))).source, 'refusal');
});

test('claude: a hung SDK call is cut at the budget', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  _internals.setAnthropicClient({ messages: { create: () => new Promise(() => {}) } });
  const j = await judge(turn('plant dhoop se khaana banata hai'), { budgetMs: 50 });
  assert.equal(j.source, 'fallback');
});

test('mockJudge: Hinglish and Devanagari "don\'t know"', () => {
  for (const t of ['pata nahi sir', 'nahi pata', 'sir mujhe maloom nahi', 'yaad nahi aa raha', 'malum nahi', 'मुझे नहीं पता', 'I don\'t remember this one', 'no idea sir']) {
    assert.equal(mockJudge(root, t).assessment, 'dont_know', t);
  }
});

test('mockJudge: Hinglish and Devanagari science words count as keywords', () => {
  assert.equal(mockJudge(root, 'plants sunlight, carbon dioxide aur water se glucose banate hain aur oxygen release karte hain').assessment, 'solid');
  assert.equal(mockJudge(root, 'पौधे सूरज की रोशनी, पानी और कार्बन डाइऑक्साइड से ग्लूकोज़ बनाते हैं, ऑक्सीजन निकलती है').assessment, 'solid');
  assert.equal(mockJudge(node('co2_entry'), 'patti ke neeche stomach hote hain, guard cells kholte hain').assessment, 'solid');
});

test('mockJudge: recited text scores low own-words, an example scores high', () => {
  const recited = mockJudge(root, 'Green plants use sunlight, carbon dioxide and water to make glucose and release oxygen in the presence of light and chlorophyll.');
  assert.equal(recited.words_score, 1);
  const own = mockJudge(node('diffusion'), 'Molecules zyada wali jagah se kam wali jagah apne aap jaate hain, jaise chai mein cheeni phail jaati hai');
  assert.ok(own.words_score >= 4, `got ${own.words_score}`);
});

test('mockJudge: too short, not an answer, off topic', () => {
  assert.equal(mockJudge(root, 'haan').assessment, 'unclear');
  assert.equal(mockJudge(root, 'Thank you for watching. Please subscribe.').assessment, 'unclear');
  assert.equal(mockJudge(root, 'kya bola tha aapne?').assessment, 'unclear');
  assert.equal(mockJudge(node('energy_conversion'), 'Mujhe cricket khelna pasand hai, kal match hai').assessment, 'off_topic');
});

test('an explain marking note reaches the judge on explain turns only; without one, no empty line is added', () => {
  const base = { name: 'Photosynthesis', core: 'Plants make glucose.' };
  const node = { ...base, explain_marking: 'Not numbering the events is fine.' };
  const withNote = buildUser({ node, phase: 'explain', question: 'Q?', transcript: 'abc' });
  assert.match(withNote, /^Marking note: Not numbering the events is fine\.$/m);
  assert.doesNotMatch(buildUser({ node, phase: 'apply', question: 'Q?', transcript: 'abc' }), /Marking note/);
  const without = buildUser({ node: base, phase: 'explain', question: 'Q?', transcript: 'abc' });
  assert.doesNotMatch(without, /Marking note/);
  assert.doesNotMatch(without, /\n\n/);
});

test('judge rules: a wrong answer on the topic is "missing", never "off_topic"', () => {
  assert.match(SYSTEM, /An answer on the right topic that is wrong is "missing", never "off_topic"/);
});
