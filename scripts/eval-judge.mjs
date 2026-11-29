// Judge eval over test/fixtures/judge-eval.json (synthetic answers).
// Usage:
//   node scripts/eval-judge.mjs --mock                          keyword judge only, no network
//   node --env-file=.env scripts/eval-judge.mjs [--old] [--pace 9000] [--limit N] [--only id,id]
// --old runs the pre-Nov-29 prompt (kept below) through the same Groq call, for comparison.
// Pace default keeps a ~1k-token judge under the free plan's 8k tokens/min.
import { readFileSync } from 'node:fs';
import { judge, mockJudge, _internals, judgeProvider } from '../server/examiner.js';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d);
const variant = flag('--mock') ? 'mock' : flag('--old') ? 'old' : 'new';
const pace = Number(opt('--pace', 9000));
const only = opt('--only', '').split(',').filter(Boolean);

const chapter = JSON.parse(readFileSync(new URL('../content/photosynthesis.json', import.meta.url)));
let { cases } = JSON.parse(readFileSync(new URL('../test/fixtures/judge-eval.json', import.meta.url)));
if (only.length) cases = cases.filter((c) => only.includes(c.id));
cases = cases.slice(0, Number(opt('--limit', cases.length)));
if (variant !== 'mock' && judgeProvider() !== 'groq') throw new Error('eval needs GROQ_API_KEY (and no ANTHROPIC_API_KEY); or pass --mock');

// The judge prompt as of commit a07f8c7, verbatim.
const oldSystem = (chapter) => `You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students.
Students answer by voice in Hindi, English or Hinglish code-mix. You receive a speech-to-text transcript, which can contain recognition errors.
Your only job on each turn is to JUDGE the student's latest answer to the question that was asked. You never teach, hint or give the answer during the viva.

Judge against the concept's "core" below. Rules:
- assessment:
  - "solid": the key idea is correct and complete enough for Class 10, even if the wording is informal or in Hindi.
  - "shaky": partly right, vague, or right words with a wrong or missing mechanism.
  - "missing": wrong, or only restates the question.
  - "dont_know": the student says they do not know (pata nahi, nahi pata, I don't know, yaad nahi).
  - "off_topic": talks about something unrelated to the question.
  - "unclear": the transcript is too garbled or too short to judge fairly.
- For an "apply" question, judge whether the student USED the concept to reason about the new situation. A memorised definition is not enough.
- heard_clearly: false only if the transcript looks like a recognition error (nonsense words, cut off mid-sentence). Then set assessment "unclear".
- words_score (1-5): how much the answer is in the student's OWN words. 1 = recited textbook lines or one keyword; 3 = mix; 5 = clearly their own explanation, with their own example or analogy. Judge expression, not correctness.
- evidence: one short English sentence on what the student said that drove your judgement. Quote a few words if useful.
- ack: a neutral spoken acknowledgement in simple Hinglish, at most 6 words, e.g. "Theek hai." or "Achha, samjha." Never say whether the answer was right. Never praise or correct.
- readback_say: only when heard_clearly is false: one Hinglish line that reads back what you heard and asks them to repeat, e.g. "Maine suna: '...'. Kya yahi kehna tha? Ek baar phir bolo." Otherwise "".
Write Hinglish in Latin script. Keep spoken text short; it is read aloud by a text-to-speech voice.
The transcript may be in Devanagari, Latin script or both; judge the meaning, not the script.

Chapter: ${chapter.title}`;
const oldUser = ({ node, phase, question, transcript }) =>
  [
    `Concept: ${node.id} (${node.name})`,
    `Core idea to judge against: ${node.core}`,
    `Question type: ${phase}`,
    `Question asked: ${question}`,
    `Student's answer (transcript): """${transcript}"""`,
  ].join('\n\n');

async function runOld(input) {
  const { text, usage } = await _internals.groqChat({
    system: oldSystem(chapter),
    user: oldUser(input),
    schema: _internals.JUDGEMENT_SCHEMA,
  });
  try {
    return { ...JSON.parse(text), source: 'groq', usage };
  } catch {
    return { assessment: 'PARSE_ERROR', source: 'groq', usage };
  }
}

const rows = [];
for (const [i, c] of cases.entries()) {
  const node = chapter.nodes.find((n) => n.id === c.node);
  const input = { chapter, node, phase: c.phase, question: c.phase === 'explain' ? node.explain_q : node.apply_probe, transcript: c.transcript, recent: [] };
  const t0 = performance.now();
  let j;
  try {
    j = variant === 'mock' ? mockJudge(node, c.transcript) : variant === 'old' ? await runOld(input) : await judge(input);
  } catch (err) {
    j = { assessment: 'ERROR', source: err.message.slice(0, 60) };
  }
  const ms = Math.round(performance.now() - t0);
  const ok = c.expect.includes(j.assessment);
  const wOk = !c.words || (j.words_score >= c.words[0] && j.words_score <= c.words[1]);
  rows.push({ id: c.id, ok, wOk, hasWords: Boolean(c.words), ms, source: j.source, pt: j.usage?.prompt_tokens ?? 0, ct: j.usage?.completion_tokens ?? 0 });
  console.log(`${ok ? 'ok  ' : 'MISS'} ${wOk ? ' ' : 'w'} ${c.id.padEnd(24)} want ${c.expect.join('|').padEnd(17)} got ${String(j.assessment).padEnd(9)} w${j.words_score ?? '-'} ${String(j.source).padEnd(8)} ${ms}ms pt${rows.at(-1).pt}`);
  if (variant !== 'mock' && i < cases.length - 1 && j.source !== 'local') await new Promise((r) => setTimeout(r, pace));
}

const called = rows.filter((r) => r.pt);
const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const p50 = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0);
const wRows = rows.filter((r) => r.hasWords);
console.log(
  JSON.stringify({
    variant,
    n: rows.length,
    assessment_acc: +(rows.filter((r) => r.ok).length / rows.length).toFixed(3),
    words_in_range: +(wRows.filter((r) => r.wOk).length / Math.max(1, wRows.length)).toFixed(3),
    model_calls: called.length,
    avg_prompt_tokens: avg(called.map((r) => r.pt)),
    avg_completion_tokens: avg(called.map((r) => r.ct)),
    total_tokens: called.reduce((a, r) => a + r.pt + r.ct, 0),
    p50_ms_model: p50(called.map((r) => r.ms)),
    fallbacks: rows.filter((r) => r.source === 'fallback').length,
  }),
);
