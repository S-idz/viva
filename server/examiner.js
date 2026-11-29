// Judges one spoken answer. Groq gpt-oss-120b (free plan) or Claude Haiku 5.5, whichever key is set
// (Claude wins if both). With no key, a keyword fallback, so the app and the tests run with no keys
// (clearly labelled "demo mode" in the UI). A model judge that is slow, fails or returns a malformed
// verdict also falls back to the keyword judge, so a turn never hangs and judge() never throws.
import Anthropic from '@anthropic-ai/sdk';

export const hasAnthropic = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const hasGroqJudge = () => Boolean(process.env.GROQ_API_KEY);
export const judgeProvider = () => (hasAnthropic() ? 'claude' : hasGroqJudge() ? 'groq' : null);
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_CHAT = 'https://api.groq.com/openai/v1/chat/completions';
// Judge p50 is ~0.8 s on Groq; past this the turn uses the keyword judge instead.
export const JUDGE_BUDGET_MS = Number(process.env.JUDGE_TIMEOUT_MS) || 4000;
const DEBRIEF_BUDGET_MS = 6000;

let groqReasoningParam = true; // dropped once if the model rejects reasoning_effort

async function groqChat({ system, user, schema, maxTokens = 1024, signal, deadline = Date.now() + 20_000 }) {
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
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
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
    // Free plan: 8,000 tokens/min. Wait once, but only if the window frees up inside our budget.
    const msg = await res.text();
    const wait = Number(msg.match(/try again in ([\d.]+)s/)?.[1]) * 1000 + 200;
    if (!(wait > 0 && Date.now() + wait < deadline - 500)) throw new Error(`groq 429: ${msg.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, wait));
    res = await call();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`groq ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return { text: data.choices?.[0]?.message?.content ?? '', usage: data.usage };
}

let client;
const anthropic = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 15_000 }));

const ASSESSMENTS = ['solid', 'shaky', 'missing', 'dont_know', 'off_topic', 'unclear'];
const JUDGEMENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['heard_clearly', 'assessment', 'words_score', 'evidence', 'ack', 'readback_say'],
  properties: {
    heard_clearly: { type: 'boolean' },
    assessment: { type: 'string', enum: ASSESSMENTS },
    words_score: { type: 'integer' },
    evidence: { type: 'string' },
    ack: { type: 'string' },
    readback_say: { type: 'string' },
  },
};

// Static, so providers can cache it as a prefix (Haiku 5.5 caches from 512 tokens). Everything that
// changes per turn goes in the user message.
export const SYSTEM = `You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students. Judge ONE answer to the question asked. Never teach, hint or give the answer.

You get the concept, its core idea, the question type (explain or apply), the question, and a speech-to-text transcript of the answer. Students speak Hindi, English or Hinglish. The transcript may be Devanagari, romanised Hindi or mixed, and has recognition errors. Judge the meaning, not the script, grammar or accent. Hindi terms count fully: roshni/prakash/प्रकाश = light, patti/पत्ती = leaf, jad/जड़ = root, रंध्र = stomata, विसरण = diffusion, urja/ऊर्जा = energy, मंड = starch.

assessment, pick the first that fits:
- unclear: too garbled or cut off to tell what they meant, only filler ("hmm", "haan"), or not an answer at all (e.g. a stray "thank you for watching").
- dont_know: says they don't know or can't recall (pata nahi, nahi pata, maloom nahi, yaad nahi, मुझे नहीं पता, no idea) without a real attempt.
- off_topic: about something else entirely.
- solid: the key idea of the core is right, at Class 10 depth. Informal words, Hindi, or a missing textbook term are fine.
- shaky: partly right: vague, a bare keyword with no explanation, or the right words with a wrong or missing mechanism.
- missing: wrong, mixes it up with another idea, or only repeats the question.
For apply: solid only if they use the concept to reason about the new situation and reach the right outcome. A recited definition that does not address the situation is missing.

Mishear vs wrong: if a word looks like a speech-recognition slip for the right term ("stomach" or "stoma ta" for stomata, "guard sales" for guard cells, "klorofil"), judge the intended word. Wrong science is missing; a misheard word is not.

heard_clearly: false only if you cannot tell what they meant (then assessment is "unclear").
words_score 1-5, how much is in their OWN words, not correctness: 1 = recited textbook lines (English or shuddh Hindi) or a single keyword; 3 = mix; 5 = clearly their own explanation, with their own example or analogy.
evidence: one short English sentence on what drove the judgement, quoting a few words.
ack: neutral spoken Hinglish, at most 6 words, e.g. "Theek hai." or "Achha." Never say right or wrong, never praise or correct.
readback_say: only if heard_clearly is false: one Hinglish line reading back what you heard and asking them to repeat, e.g. "Maine suna: '...'. Kya yahi kehna tha? Ek baar phir bolo." Otherwise "".
Spoken text is Latin-script Hinglish and short; a text-to-speech voice reads it aloud.`;

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}...` : s);

export function buildUser({ node, phase, question, transcript, recent = [] }) {
  // The last two turns are enough to resolve "haan, wahi" after a read-back.
  const earlier = recent.slice(-2).map((t) => `${t.role}: ${clip(String(t.text || ''), 200)}`);
  return [
    `Concept: ${node.name}`,
    `Core: ${node.core}`,
    `Type: ${phase}`,
    `Question: ${question}`,
    earlier.length ? `Earlier turns:\n${earlier.join('\n')}` : '',
    `Answer transcript: """${transcript}"""`,
  ]
    .filter(Boolean)
    .join('\n');
}

// Pulls a JSON object out of model text (bare, fenced, or with prose around it). Null if none.
export function parseJudgement(text) {
  if (typeof text !== 'string') return null;
  const s = text.replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
}

const PRAISE = /\b(sahi|galat|correct|wrong|right|great|excellent|perfect|shabash|badhiya|bahut achha|well done)\b/i;
const str = (v, n) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');

// Checks and normalises a verdict. Null if it can't be used (then we retry or fall back).
export function validateJudgement(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const assessment = typeof o.assessment === 'string' ? o.assessment.trim().toLowerCase() : '';
  if (!ASSESSMENTS.includes(assessment)) return null;
  let heard = o.heard_clearly;
  if (heard === 'true' || heard === 'false') heard = heard === 'true';
  if (typeof heard !== 'boolean') heard = assessment !== 'unclear';
  const w = Number(o.words_score);
  const ack = str(o.ack, 60);
  return {
    heard_clearly: heard && assessment !== 'unclear',
    assessment: heard ? assessment : 'unclear',
    words_score: Number.isFinite(w) ? Math.min(5, Math.max(1, Math.round(w))) : 3,
    evidence: str(o.evidence, 240),
    ack: !ack || PRAISE.test(ack) || ack.split(' ').length > 8 ? 'Theek hai.' : ack,
    readback_say: heard ? '' : str(o.readback_say, 240),
  };
}

async function askModel(provider, user, signal, deadline) {
  if (provider === 'groq') {
    return groqChat({ system: SYSTEM, user, schema: JUDGEMENT_SCHEMA, maxTokens: 700, signal, deadline });
  }
  const res = await anthropic().messages.create(
    {
      model: MODEL,
      max_tokens: 400,
      thinking: { type: 'disabled' },
      output_config: { effort: 'low', format: { type: 'json_schema', schema: JUDGEMENT_SCHEMA } },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    },
    { signal, timeout: Math.max(500, deadline - Date.now()) },
  );
  if (res.stop_reason === 'refusal') return { refusal: true };
  return { text: res.content.find((b) => b.type === 'text')?.text ?? '', usage: res.usage };
}

const DK_SHORT = 7; // a "pata nahi" this short is not worth a model call

export async function judge({ node, phase, question, transcript, recent = [] }, { budgetMs = JUDGE_BUDGET_MS } = {}) {
  const provider = judgeProvider();
  const t = String(transcript || '').trim();
  if (!provider) return mockJudge(node, t);
  // Cheap local verdicts: nothing heard, or a bare "pata nahi".
  if (!t) return { ...mockJudge(node, t), source: 'local' };
  if (DONT_KNOW.test(t) && words(t).length <= DK_SHORT) return { ...mockJudge(node, t), source: 'local' };

  const user = buildUser({ node, phase, question, transcript: t, recent });
  const ac = new AbortController();
  const deadline = Date.now() + budgetMs;
  let timer;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(() => {
      ac.abort();
      rej(new Error(`timeout after ${budgetMs} ms`));
    }, budgetMs);
  });
  const run = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await askModel(provider, user, ac.signal, deadline);
      if (out.refusal) return { ...mockJudge(node, t), source: 'refusal' };
      const v = validateJudgement(parseJudgement(out.text));
      if (v) return { ...v, source: provider, usage: out.usage };
      console.warn(`[judge] ${provider} malformed verdict (attempt ${attempt + 1}): ${clip(String(out.text), 120)}`);
    }
    throw new Error('malformed verdict twice');
  };
  try {
    return await Promise.race([run(), timeout]);
  } catch (err) {
    console.warn(`[judge] ${provider} failed (${err.message}); using keyword judge`);
    return { ...mockJudge(node, t), source: 'fallback', fallback_reason: clip(err.message, 120) };
  } finally {
    clearTimeout(timer);
    ac.abort();
  }
}

// Keyword judge: overlap with the concept's core text, plus Hindi/Hinglish synonyms. Crude on
// purpose: it boots the app without keys, keeps the engine tests deterministic, and backs up a
// failed model call.
const STOP = new Set('the and from with into that this are for has have their which where light more on of to in a is by be as it make'.split(' '));
const DONT_KNOW =
  /\b(pata\s*na?hi?n?|na?hi?n?\s*pata|pta\s*nhi|ma+l(?:u+|o+)m\s*na?hi?n?|na?hi?n?\s*ma+l(?:u+|o+)m|yaad\s*na?hi?n?|i\s*don'?t\s*know|dont\s*know|do\s*not\s*know|no\s*idea|i\s*forgot|bhool\s*gay[aie]|don'?t\s*remember)\b|पता\s*नहीं|नहीं\s*पता|मालूम\s*नहीं|नहीं\s*मालूम|याद\s*नहीं/i;
// Hindi / Hinglish / Devanagari science words -> the English words used in content cores.
const SYN = [
  [/dhoop|roshni|prakash|sur[a]?j|surya|धूप|रोशनी|प्रकाश|सूरज|सूर्य/i, 'sunlight light'],
  [/\bpa+ni\b|\bjal\b|पानी|जल/i, 'water'],
  [/\bpatt[aie]|pattiy|पत्त/i, 'leaf leaves'],
  [/\bjad\b|\bjadh|\bjad[eo]n|जड़|जड/i, 'roots absorb'],
  [/\bkha+na\b|bhojan|खाना|भोजन/i, 'food'],
  [/\burja\b|ऊर्जा|एनर्जी/i, 'energy'],
  [/ऑक्सीजन|ऑक्सिजन|oxijan/i, 'oxygen'],
  [/कार्बन|\bco\s?2\b/i, 'carbon dioxide'],
  [/क्लोरोफिल|हरितलवक|haritlavak|klorofil/i, 'chlorophyll'],
  [/ग्लूकोज|शर्करा|sharkara/i, 'glucose'],
  [/मंड|स्टार्च/i, 'starch'],
  [/आयोडीन/i, 'iodine'],
  [/रंध्र|स्टोमेटा|छेद|stoma\s?ta|stomach/i, 'stomata pores'],
  [/विसरण|फैल|phail/i, 'diffusion'],
  [/जाइलम|zyle?m/i, 'xylem vessels'],
  [/वाष्पोत्सर्जन|bhaap|भाप/i, 'transpiration'],
  [/सांद्रता|zyada.*kam|ज़्यादा.*कम|ज्यादा.*कम|adhik.*kam/i, 'concentration higher lower'],
  [/rasayanik|रासायनिक/i, 'chemical'],
  [/badal|बदल|ban jaat|बन जात/i, 'converted changes form'],
];
const NOT_ANSWER = /thank(s| you) for watching|please subscribe|like and subscribe/i;
const REPEAT = /kya bola|phir se (bolo|puchho)|repeat (the )?question|sawaal (kya|phir)|फिर से बोलो|क्या बोला/i;
const RECITED = /(is the process|process by which|is defined as)|प्रक्रिया|सांद्रता|अणु|क्षेत्र/gi;
const OWN = /\b(jaise|jaisa|for example|example|matlab|socho|like when|mere ghar|maine dekha)\b|जैसे|मतलब/i;
const words = (s) => s.split(/\s+/).filter(Boolean);
const tri = (ws) => new Set(ws.slice(2).map((_, i) => ws.slice(i, i + 3).join(' ')));

export function mockJudge(node, transcript) {
  const raw = String(transcript || '').trim();
  const t = raw.toLowerCase();
  const base = { heard_clearly: true, readback_say: '', source: 'mock' };
  if (!t || words(t).length < 2) {
    return { ...base, heard_clearly: false, assessment: 'unclear', words_score: 1, evidence: 'too short', ack: '' };
  }
  if (NOT_ANSWER.test(raw) || (REPEAT.test(raw) && words(t).length < 15)) {
    return { ...base, heard_clearly: false, assessment: 'unclear', words_score: 1, evidence: 'not an answer', ack: '' };
  }
  const syn = SYN.filter(([re]) => re.test(raw)).map(([, en]) => en);
  const expanded = `${t} ${syn.join(' ')}`;
  const keys = [...new Set(node.core.toLowerCase().match(/[a-z0-9]{4,}/g))].filter((w) => !STOP.has(w));
  const hits = keys.filter((k) => expanded.includes(k) || (k.length > 5 && expanded.includes(k.slice(0, -1))));
  if (DONT_KNOW.test(raw) && hits.length < 2) {
    return { ...base, assessment: 'dont_know', words_score: 1, evidence: 'said they do not know', ack: 'Koi baat nahi.' };
  }
  const ratio = hits.length / Math.max(1, Math.min(keys.length, 6));
  // No core word, no science synonym, not even the concept's name: treat as off topic (a redirect).
  const named = node.name.toLowerCase().match(/[a-z]{4,}/g)?.some((w) => t.includes(w));
  const assessment = !hits.length && !syn.length && !named ? 'off_topic' : ratio >= 0.5 ? 'solid' : ratio >= 0.2 ? 'shaky' : 'missing';
  // Own words: runs copied from the core, or textbook register, read as recited; an example reads as own.
  const coreTri = tri(words(node.core.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')));
  const copied = [...tri(words(t.replace(/[^a-z0-9 ]/g, ' ')))].filter((g) => coreTri.has(g)).length;
  const recited = (raw.match(RECITED) || []).length;
  const wordsScore = copied >= 4 || recited >= 3 ? 1 : copied >= 2 || recited ? 2 : OWN.test(raw) ? 4 : 3;
  return {
    ...base,
    assessment,
    words_score: wordsScore,
    evidence: `matched: ${hits.slice(0, 5).join(', ') || 'nothing'}`,
    ack: 'Theek hai.',
  };
}

export async function debriefLine(chapter, rep) {
  const fallback = rep.stuck
    ? `Viva khatam. Tumhara concept score ${rep.concept} hai aur apne shabdon wala score ${rep.words}. Sabse zyada atke: ${rep.stuck.name}. Wahan se dobara padhna shuru karo.`
    : `Viva khatam. Concept score ${rep.concept}, apne shabdon wala score ${rep.words}. Bahut badhiya, koi bada gap nahi mila.`;
  // Scores and the stuck point are spoken from code, so the model can never misstate them.
  // The tip comes from content (node.revise) if present, else one line from the model.
  if (!rep.stuck) return fallback;
  const stuck = chapter.nodes.find((n) => n.id === rep.stuck.id);
  const head = fallback.replace(/ Wahan se dobara padhna shuru karo\.$/, '');
  if (stuck?.revise) return `${head} ${stuck.revise}`;
  const provider = judgeProvider();
  if (!provider || !stuck) return fallback;
  const system = `You help an Indian Class 10 student revise after a science viva on the NCERT chapter "${chapter.title}". Reply with ONE sentence of simple Hinglish in Latin script, at most 160 characters, no markdown, no scores. Name the concept, then give one concrete revision step from that NCERT chapter: a specific activity, diagram or experiment to redo or draw, e.g. "Stomata ke liye NCERT ka leaf ke neeche wala diagram banao aur CO2 ka raasta arrow se dikhao." Use only the chapter's own activities, no outside analogies. Address the student as "tum".`;
  const user = `Concept they got stuck at: ${stuck.name}. Core idea: ${stuck.core}`;
  try {
    let tip;
    const signal = AbortSignal.timeout(DEBRIEF_BUDGET_MS);
    if (provider === 'groq') {
      tip = (await groqChat({ system, user, maxTokens: 400, signal, deadline: Date.now() + DEBRIEF_BUDGET_MS })).text;
    } else {
      const res = await anthropic().messages.create(
        {
          model: MODEL,
          max_tokens: 400,
          thinking: { type: 'disabled' },
          output_config: { effort: 'low' },
          system,
          messages: [{ role: 'user', content: user }],
        },
        { signal, timeout: DEBRIEF_BUDGET_MS },
      );
      tip = res.content.find((b) => b.type === 'text')?.text;
    }
    tip = (tip || '').trim().replace(/\s+/g, ' ').slice(0, 220);
    return tip ? `${head} ${tip}` : fallback;
  } catch {
    return fallback;
  }
}

// Test and eval seams.
export const _internals = { groqChat, JUDGEMENT_SCHEMA, setAnthropicClient: (c) => (client = c) };
