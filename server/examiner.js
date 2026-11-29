// Judges one spoken answer. Groq gpt-oss-120b (free plan) or Claude Haiku 5.5, whichever key is set
// (Claude wins if both). With no key, a keyword fallback, so the app and the tests run with no keys
// (clearly labelled "demo mode" in the UI).
import Anthropic from '@anthropic-ai/sdk';

export const hasAnthropic = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const hasGroqJudge = () => Boolean(process.env.GROQ_API_KEY);
export const judgeProvider = () => (hasAnthropic() ? 'claude' : hasGroqJudge() ? 'groq' : null);
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_CHAT = 'https://api.groq.com/openai/v1/chat/completions';

let groqReasoningParam = true; // dropped once if the model rejects reasoning_effort

async function groqChat({ system, user, schema, maxTokens = 1024 }) {
  const body = {
    model: GROQ_MODEL,
    temperature: 0,
    max_completion_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'judgement', strict: true, schema } };
  if (groqReasoningParam) body.reasoning_effort = 'low';

  const call = () =>
    fetch(GROQ_CHAT, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  let res = await call();
  if (res.status === 400 && body.reasoning_effort) {
    const err = await res.text();
    if (/reasoning/i.test(err)) {
      groqReasoningParam = false;
      delete body.reasoning_effort;
      res = await call();
    } else {
      throw new Error(`groq 400: ${err.slice(0, 300)}`);
    }
  }
  if (res.status === 429) {
    // Free plan: 8,000 tokens/min. Wait once if Groq says the window frees up soon.
    const msg = await res.text();
    const wait = Number(msg.match(/try again in ([\d.]+)s/)?.[1]);
    if (!(wait > 0 && wait <= 12)) throw new Error(`groq 429: ${msg.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, wait * 1000 + 200));
    res = await call();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`groq ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return { text: data.choices?.[0]?.message?.content ?? '', usage: data.usage };
}

let client;
const anthropic = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 15_000 }));

const JUDGEMENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['heard_clearly', 'assessment', 'words_score', 'evidence', 'ack', 'readback_say'],
  properties: {
    heard_clearly: { type: 'boolean' },
    assessment: { type: 'string', enum: ['solid', 'shaky', 'missing', 'dont_know', 'off_topic', 'unclear'] },
    words_score: { type: 'integer' },
    evidence: { type: 'string' },
    ack: { type: 'string' },
    readback_say: { type: 'string' },
  },
};

const systemPrompt = (chapter) => `You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students.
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

export async function judge({ chapter, node, phase, question, transcript, recent }) {
  const provider = judgeProvider();
  if (!provider) return mockJudge(node, transcript);

  const user = [
    `Concept: ${node.id} (${node.name})`,
    `Core idea to judge against: ${node.core}`,
    `Question type: ${phase}`,
    `Question asked: ${question}`,
    recent.length ? `Recent turns:\n${recent.map((t) => `${t.role}: ${t.text}`).join('\n')}` : '',
    `Student's answer (transcript): """${transcript}"""`,
  ]
    .filter(Boolean)
    .join('\n\n');

  if (provider === 'groq') {
    const { text, usage } = await groqChat({ system: systemPrompt(chapter), user, schema: JUDGEMENT_SCHEMA });
    return { ...JSON.parse(text), source: 'groq', usage };
  }

  const res = await anthropic().messages.create({
    model: MODEL,
    max_tokens: 1024,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: JUDGEMENT_SCHEMA } },
    system: [{ type: 'text', text: systemPrompt(chapter), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') return { ...mockJudge(node, transcript), source: 'refusal' };
  const text = res.content.find((b) => b.type === 'text')?.text ?? '{}';
  return { ...JSON.parse(text), source: 'claude', usage: res.usage };
}

// Keyword overlap with the concept's core text. Crude on purpose: it only exists so the app
// boots and can be clicked through without keys, and so the engine tests are deterministic.
const STOP = new Set('the and from with into that this are for has have their which where light more on of to in a is by be as it'.split(' '));
export function mockJudge(node, transcript) {
  const t = transcript.toLowerCase();
  if (!t.trim() || t.trim().split(/\s+/).length < 2) {
    return { heard_clearly: false, assessment: 'unclear', words_score: 1, evidence: 'too short', ack: '', readback_say: '', source: 'mock' };
  }
  if (/pata nahi|nahi pata|don'?t know|yaad nahi|maloom nahi/.test(t)) {
    return { heard_clearly: true, assessment: 'dont_know', words_score: 1, evidence: 'said they do not know', ack: 'Koi baat nahi.', readback_say: '', source: 'mock' };
  }
  const keys = [...new Set(node.core.toLowerCase().match(/[a-z0-9]{4,}/g))].filter((w) => !STOP.has(w));
  const hits = keys.filter((k) => t.includes(k));
  const ratio = hits.length / Math.max(1, Math.min(keys.length, 6));
  const assessment = ratio >= 0.5 ? 'solid' : ratio >= 0.2 ? 'shaky' : 'missing';
  return {
    heard_clearly: true,
    assessment,
    words_score: hits.length > 4 ? 2 : 3,
    evidence: `matched: ${hits.slice(0, 5).join(', ') || 'nothing'}`,
    ack: 'Theek hai.',
    readback_say: '',
    source: 'mock',
  };
}

export async function debriefLine(chapter, rep) {
  const fallback = rep.stuck
    ? `Viva khatam. Tumhara concept score ${rep.concept} hai aur apne shabdon wala score ${rep.words}. Sabse zyada atke: ${rep.stuck.name}. Wahan se dobara padhna shuru karo.`
    : `Viva khatam. Concept score ${rep.concept}, apne shabdon wala score ${rep.words}. Bahut badhiya, koi bada gap nahi mila.`;
  // Scores and the stuck point are spoken from code, so the model can never misstate them.
  // The model only adds one revision tip about the stuck concept.
  const provider = judgeProvider();
  if (!provider || !rep.stuck) return fallback;
  const stuck = chapter.nodes.find((n) => n.id === rep.stuck.id);
  const system = 'You help an Indian Class 10 student revise after a science viva. Reply with ONE sentence of simple Hinglish in Latin script, at most 160 characters, no markdown, no scores: one concrete thing to do or picture first to understand the concept. Address the student as "tum".';
  const user = `Concept they got stuck at: ${stuck.name}. Core idea: ${stuck.core}`;
  try {
    let tip;
    if (provider === 'groq') {
      tip = (await groqChat({ system, user, maxTokens: 400 })).text;
    } else {
      const res = await anthropic().messages.create({
        model: MODEL,
        max_tokens: 400,
        thinking: { type: 'disabled' },
        output_config: { effort: 'low' },
        system,
        messages: [{ role: 'user', content: user }],
      });
      tip = res.content.find((b) => b.type === 'text')?.text;
    }
    tip = (tip || '').trim().replace(/\s+/g, ' ').slice(0, 220);
    return tip ? `${fallback.replace(/ Wahan se dobara padhna shuru karo\.$/, '')} ${tip}` : fallback;
  } catch {
    return fallback;
  }
}
