// Judges one spoken answer. Groq gpt-oss-120b (free plan) or Claude Haiku 5.5, whichever key is set
// (Claude wins if both). With no key, a keyword fallback, so the app and the tests run with no keys
// (clearly labelled "demo mode" in the UI). A model judge that is slow, fails or returns a malformed
// verdict also falls back to the keyword judge, so a turn never hangs and judge() never throws.
import Anthropic from '@anthropic-ai/sdk';
import { langInfo, lines, loc } from './i18n.js';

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

// Static, so a provider can cache it as a prefix; everything per turn goes in the user message.
// This is the a07f8c7 rubric minus its chapter line: a longer rubric with code-mix glossary and
// mishear rules scored no better on scripts/eval-judge.mjs (90% vs 90%) at +100 tokens, so not kept.
export const SYSTEM = `You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students.
Students answer by voice in English, Hindi or any Indian language, often code-mixed with English. You receive a speech-to-text transcript, which can contain recognition errors.
Your only job on each turn is to JUDGE the student's latest answer to the question that was asked. You never teach, hint or give the answer during the viva.

Judge against the concept's "core" below. Rules:
- assessment:
  - "solid": the key idea is correct and complete enough for Class 10, even if the wording is informal or not in English.
  - "shaky": partly right, vague, or right words with a wrong or missing mechanism.
  - "missing": wrong (including a wrong idea about this topic, such as a common misconception), or only restates the question.
  - "dont_know": the student says they do not know (pata nahi, nahi pata, I don't know, yaad nahi).
  - "off_topic": talks about something unrelated to the question's topic. An answer on the right topic that is wrong is "missing", never "off_topic".
  - "unclear": the transcript is too garbled or too short to judge fairly.
- For an "apply" question, judge whether the student USED the concept to reason about the new situation. A memorised definition is not enough.
- heard_clearly: false only if the transcript looks like a recognition error (nonsense words, cut off mid-sentence). Then set assessment "unclear".
- words_score (1-5): how much the answer is in the student's OWN words. 1 = recited textbook lines or one keyword; 3 = mix; 5 = clearly their own explanation, with their own example or analogy. Judge expression, not correctness.
- evidence: one short English sentence on what the student said that drove your judgement. Quote a few words if useful.
- ack: a neutral spoken acknowledgement in simple Hinglish, at most 6 words, e.g. "Theek hai." or "Achha, samjha." Never say whether the answer was right. Never praise or correct.
- readback_say: only when heard_clearly is false: one Hinglish line that reads back what you heard and asks them to repeat, e.g. "Maine suna: '...'. Kya yahi kehna tha? Ek baar phir bolo." Otherwise "".
Write Hinglish in Latin script. Keep spoken text short; it is read aloud by a text-to-speech voice.
The transcript may be in Devanagari, Latin script or both; judge the meaning, not the script.`;

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}...` : s);

export function buildUser({ node, phase, question, transcript, recent = [] }) {
  // The last two turns are enough to resolve "haan, wahi" after a read-back.
  const earlier = recent.slice(-2).map((t) => `${t.role}: ${clip(String(t.text || ''), 200)}`);
  return [
    `Concept: ${node.name}`,
    `Core: ${node.core}`,
    // An explain-only marking note (content's explain_marking), e.g. what counts as complete for an overview.
    phase === 'explain' && node.explain_marking ? `Marking note: ${node.explain_marking}` : '',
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
  // Light
  [/para?vart|परावर्त/i, 'reflection reflected'],
  [/apa?vart|अपवर्त/i, 'refraction'],
  [/apa?vartanank|अपवर्तनांक/i, 'refractive index'],
  [/darpan|दर्पण|sheesh|शीश|\baa?ina\b|आईना|आइना/i, 'mirror'],
  [/\bka+n?ch\b|काँच|कांच/i, 'glass'],
  [/लेंस|लेन्स/i, 'lens'],
  [/kiran|किरण/i, 'rays'],
  [/ava?tal|अवतल/i, 'concave'],
  [/uttal|उत्तल/i, 'convex'],
  [/pratibimb|प्रतिबिंब|प्रतिबिम्ब/i, 'image'],
  [/fokas|phokas|फोकस|फ़ोकस/i, 'focus'],
  [/\bmud(a|i|e|t|na)|मुड़|मुड/i, 'bends'],
  [/abhilamb|अभिलंब|अभिलम्ब/i, 'normal'],
  [/aapatan|apatan|आपतन/i, 'incidence'],
  [/कोण/i, 'angle'],
  [/\bgati\b|गति|वेग/i, 'speed speeds'],
  [/kshamata|क्षमता|डायॉप्टर|डायोप्टर/i, 'power dioptre'],
  [/ikatth|इकट्ठ|ek bindu|एक बिंदु/i, 'converge'],
  [/\bulta\b|\bulti\b|उल्टा|उलटा|उल्टी|उलटी/i, 'inverted'],
  [/\bsee?dha\b|\bsidha\b|सीधा|सीधी/i, 'erect'],
  [/aabhasi|abhasi|आभासी/i, 'virtual'],
  [/vastavik|वास्तविक/i, 'real'],
  // Acids, bases and salts: Hindi terms and English chemistry words as Hindi speech-to-text spells them.
  [/अम्ल|एसिड|ऐसिड|\bamla?\b|\bamli/i, 'acid acids acidic'],
  [/क्षार|बेस(?!न)|\bkshaa?r/i, 'base bases basic alkali'],
  [/लवण|नमक|साल्ट|\blavan|\bnamak/i, 'salt salts'],
  [/khatt|खट्ट/i, 'sour acid'],
  [/kadw|kadv|कड़व|कडव/i, 'bitter'],
  [/udaa?s[ei]e?n|उदासीन|न्यूट्रल/i, 'neutral neutralise neutralisation'],
  [/soo?chak|सूचक|इंडिकेटर/i, 'indicator indicators'],
  [/लिटमस/i, 'litmus'],
  [/\bneel[aie]\b|नीला|नीले|नीली/i, 'blue'],
  [/\blaal\b|लाल/i, 'red'],
  [/gulabi|गुलाबी/i, 'pink'],
  [/\bpeel[aie]\b|पीला|पीले|पीली/i, 'yellow'],
  [/हाइड्रोजन|हाइड्रोनियम/i, 'hydrogen hydronium'],
  [/हाइड्रॉक्साइड|हाइड्रोक्साइड/i, 'hydroxide'],
  [/आयन/i, 'ions'],
  [/धातु|\bdhaa?tu/i, 'metal metals'],
  [/कार्बोनेट/i, 'carbonate'],
  [/चूने|\bcho?oo?ne\b/i, 'lime water'],
  [/दूधिया|\bdoo?dhiya/i, 'milky'],
  [/ऊष्मा|गर्मी|\bgarmi\b/i, 'heat exothermic'],
  [/दाँत|दांत|\bdaa?nt/i, 'teeth tooth'],
  [/मीठ|मिठाई|चीनी|शक्कर|\bmeetha|\bmithai|\bcheeni/i, 'sugar'],
  [/पेट|\bpet\b/i, 'stomach'],
  [/जिप्सम/i, 'gypsum'],
  [/क्रिस्टल/i, 'crystals crystallisation'],
  [/कॉपर|ताँबा|तांबा|\btaa?mba/i, 'copper'],
  // Chemical reactions
  [/अभिक्रिया|\babhikriya/i, 'reaction reactions'],
  [/अभिकारक|\babhikarak/i, 'reactants'],
  [/उत्पाद|\butpaad|\butpad\b/i, 'products'],
  [/समीकरण|\bsamikaran/i, 'equation'],
  [/संतुलि|सन्तुलि|\bsantulit/i, 'balanced balance'],
  [/द्रव्यमान|\bdravyamaan/i, 'mass'],
  [/परमाणु|\bparmanu/i, 'atoms'],
  [/संयोजन|\bsanyojan/i, 'combination combine'],
  [/वियोजन|अपघटन|\bviyojan/i, 'decomposition'],
  [/विस्थापन|\bvisthapan/i, 'displacement displaces'],
  [/अवक्षेप|\bavakshep/i, 'precipitate precipitation'],
  [/ऑक्सीकरण|उपचयन|\boxikaran|\bupchayan/i, 'oxidation oxidised'],
  [/अपचयन|\bapchayan/i, 'reduction reduced'],
  [/संक्षारण|\bsanksha?ara?n/i, 'corrosion'],
  [/जंग(?!ल)|\bjang\b|\bjung\b|\bzang\b/i, 'rust rusting'],
  [/विकृतगंध|बासी|\bbaa?si\b/i, 'rancidity rancid'],
  [/लोह[ाे]|आयरन|\blo+h[ae]\b/i, 'iron'],
  [/चाँदी|चांदी|\bchaa?ndi\b/i, 'silver'],
  [/मैग्नीशियम/i, 'magnesium'],
  [/नाइट्रोजन/i, 'nitrogen'],
  [/गैस|बुलबुल/i, 'gas bubbles'],
  [/रंग|\brang\b/i, 'colour'],
  [/तापमान|\btaa?pmaa?n/i, 'temperature'],
  [/अवस्था|\bavastha/i, 'state'],
  [/चूना|\bchoo?na\b/i, 'quicklime lime'],
  [/तेल|वसा|\btel\b/i, 'oils fats'],
  // Metals and non-metals
  [/अधातु|\badhaa?tu/i, 'non-metals'],
  [/चमक|\bchamak/i, 'lustrous shiny lustre'],
  [/आघातवर्ध्य|पीट|चादर|\bpeet|\bchaa?dar/i, 'malleable beaten sheets'],
  [/तन्य|\bta+r\b|तार/i, 'ductile drawn wires'],
  [/चालक|चालन|\bchaa?lak/i, 'conductors conduct'],
  [/विद्युत|बिजली|\bbijli|\bvidyut/i, 'electricity electric current'],
  [/भंगुर|\bbhangur|टूट|\btoot/i, 'brittle'],
  [/ध्वानिक|आवाज़|आवाज|\baa?waa?z/i, 'sonorous sound'],
  [/पारा|मर्करी|\bpaara\b/i, 'mercury'],
  [/द्रव|\bdrav\b/i, 'liquid'],
  [/ठोस|\bthos\b/i, 'solid solids'],
  [/कठोर|सख़्त|सख्त|\bkathor|\bsakht/i, 'hard hardest'],
  [/मुलायम|नरम|\bmulayam|\bnaram/i, 'soft'],
  [/सोडियम/i, 'sodium'],
  [/पोटैशियम|पोटेशियम/i, 'potassium'],
  [/मैग्नीशियम|मैग्नेशियम/i, 'magnesium'],
  [/ऐलुमिनियम|एल्युमिनियम|एल्यूमिनियम|एल्यूमीनियम/i, 'aluminium'],
  [/जिंक|जस्त|\bjast[ae]/i, 'zinc'],
  [/लोह|आयरन|\blohe?a?\b/i, 'iron'],
  [/चाँदी|चांदी|\bchaa?ndi/i, 'silver'],
  [/सोना|सोने|\bsona\b|\bsone\b/i, 'gold'],
  [/ग्रेफ़ाइट|ग्रेफाइट/i, 'graphite'],
  [/हीरा|हीरे|\bheer[ae]\b/i, 'diamond'],
  [/सल्फ़र|सल्फर|गंधक|\bgandhak/i, 'sulphur'],
  [/कोयला|कोक|\bkoyl[ae]/i, 'carbon coke'],
  [/ऑक्साइड|ऑक्सीकरण/i, 'oxide oxides'],
  [/उभयधर्मी|\bubhay/i, 'amphoteric'],
  [/अभिक्रिय|सक्रिय|\babhikriy|\bsakriy/i, 'reacts reactive reactivity'],
  [/श्रेणी|\bshreni/i, 'series'],
  [/विस्थापि?त|विस्थापन|\bvisthaa?p/i, 'displaces displace displacement'],
  [/इलेक्ट्रॉन|इलेक्ट्रान/i, 'electrons'],
  [/आयनिक|वैद्युत\s*संयोजक/i, 'ionic compounds'],
  [/गलनांक|पिघल|\bpighal/i, 'melting points'],
  [/घुल|विलयन|\bghul/i, 'dissolve dissolved solution'],
  [/अयस्क|\bayask/i, 'ores'],
  [/निष्कर्षण|\bnishkarshan/i, 'extracted extraction'],
  [/भर्जन|\bbharjan/i, 'roasting'],
  [/निस्तापन|\bnistaa?pan/i, 'calcination'],
  [/अपचयन|\bapachayan/i, 'reduced reduction'],
  [/विद्युत\s*अपघटन|अपघटन/i, 'electrolysis'],
  [/संक्षारण|\bsankshar/i, 'corrosion'],
  [/जंग(?!ल)|\bjung\b|\bzang\b/i, 'rust rusting'],
  [/यशद|\byashad/i, 'galvanising zinc'],
  [/मिश्रातु|मिश्र\s*धातु|\bmishr?aa?tu/i, 'alloy alloys'],
  [/पेंट|तेल|ग्रीस|\btel\b/i, 'painting oiling greasing'],
  [/केरोसि|केरोसी|मिट्टी\s*का\s*तेल/i, 'kerosene'],
  [/हवा|वायु|\bhawa\b|\bhava\b/i, 'air'],
  [/नमी|\bnami\b/i, 'moisture'],
  [/हरा|हरी|\bhara\b/i, 'green'],
  [/काला|काली|\bkaa?l[ae]\b/i, 'black'],
  [/खरोंच|\bkharonch/i, 'scratched'],
  // Control and coordination: Hindi terms and English biology words as Hindi speech-to-text spells them.
  [/तंत्रिका|न्यूरॉन|न्यूरोन/i, 'nerve nerves neuron neurons'],
  [/द्रुमिका|द्रुमाकृतिक|डेंड्राइट|डेन्ड्राइट/i, 'dendrite'],
  [/तंत्रिकाक्ष|एक्सॉन|एक्सोन|ऐक्सॉन/i, 'axon'],
  [/सिनेप्स|सिनैप्स|सायनेप्स|अंतर्ग्रथन/i, 'synapse'],
  [/आवेग|इम्पल्स|इंपल्स/i, 'electrical impulse'],
  [/ग्राही|रिसेप्टर/i, 'receptors'],
  [/संवेदी/i, 'sensory'],
  [/प्रेरक/i, 'motor'],
  [/मेरुरज्जु|मेरु रज्जु|स्पाइनल|रीढ़|रीढ|\breedh|\bridh/i, 'spinal cord vertebral column backbone'],
  [/मस्तिष्क|दिमाग|दिमाग़|ब्रेन|\bdimaa?g|\bmastishk/i, 'brain'],
  [/प्रतिवर्ती|रिफ्लेक्स|रिफ़्लेक्स/i, 'reflex'],
  [/पेशी|पेशियाँ|पेशियों|मसल|\bpeshi/i, 'muscle muscles'],
  [/अनैच्छिक/i, 'involuntary'],
  [/ऐच्छिक/i, 'voluntary'],
  [/अनुमस्तिष्क|सेरिबैलम|सेरेबेलम/i, 'cerebellum'],
  [/मेडुला|मेरुशीर्ष/i, 'medulla'],
  [/संतुलन|बैलेंस|\bsantulan/i, 'balance posture'],
  [/खोपड़ी|कपाल|\bkhopdi/i, 'skull bony'],
  [/हॉर्मोन|हार्मोन|होर्मोन|\bharmon/i, 'hormone hormones'],
  [/ग्रंथि|ग्रन्थि|\bgranthi/i, 'gland glands'],
  [/रक्त|खून|\bkhoon|\bkhun\b|\brakt\b/i, 'blood'],
  [/इंसुलिन|इन्सुलिन/i, 'insulin'],
  [/अग्न्याशय|पैंक्रियाज|पैंक्रियास|पैन्क्रियास/i, 'pancreas'],
  [/मधुमेह|डायबिटीज|डायबिटीज़|शुगर|\bshugar|\bmadhumeh/i, 'diabetes sugar'],
  [/पुनर्भरण|फीडबैक|फ़ीडबैक/i, 'feedback'],
  [/एड्रीनलीन|एड्रेनालाईन|एड्रिनलीन|एड्रेनलिन|अधिवृक्क/i, 'adrenaline adrenal'],
  [/थायरॉक्सिन|थायरोक्सिन|थाइरॉक्सिन|थायरॉइड|थायराइड|अवटु/i, 'thyroxin thyroid'],
  [/घेंघा|गलगंड|\bghengha/i, 'goitre'],
  [/पीयूष|पिट्यूटरी/i, 'pituitary'],
  [/बौना|\bbauna/i, 'dwarfism'],
  [/ऑक्सिन|ऑक्सीन/i, 'auxin'],
  [/जिबरेलिन|जिब्बेरेलिन|गिबरेलिन/i, 'gibberellins'],
  [/साइटोकाइनिन|साइटोकिनिन/i, 'cytokinins'],
  [/एब्सिसिक|ऐब्सिसिक/i, 'abscisic'],
  [/अनुवर्तन|ट्रॉपिज़्म|ट्रोपिज्म/i, 'tropisms'],
  [/गुरुत्व|\bgurutv/i, 'gravity'],
  [/छुई|लाजवंती|\bchhui|\bchui\b/i, 'touch-me-not touch'],
  [/स्पर्श|छूने|छूते|\bchhoo/i, 'touch'],
  [/वृद्धि|\bvriddhi/i, 'growth grow'],
  [/छाया|छाँव|छांव|\bchhaya|\bchhaon/i, 'shady'],
  [/प्ररोह/i, 'shoot shoots'],
  // Magnetic effects
  [/chumba?k|चुंबक|चुम्बक|मैग्नेट/i, 'magnet magnetic'],
  [/विद्युत[- ]?चुंबक|विद्युत[- ]?चुम्बक|इलेक्ट्रोमैग्नेट/i, 'electromagnet'],
  [/kshetra|क्षेत्र|फील्ड|फ़ील्ड/i, 'field'],
  [/\bdhaa?ra\b|धारा|करंट|करेंट/i, 'current'],
  [/\btaa?r\b|\btaa?ro\b|(?<![ऀ-ॿ])तार(?:ों|ो|े)?(?![ऀ-ॿ])|वायर/i, 'wire'],
  [/disha|दिशा/i, 'direction'],
  [/rekha|रेखा|रेखाएँ|रेखाएं/i, 'lines'],
  [/sanke?ndri|संकेंद्र|संकेन्द्र/i, 'concentric circles'],
  [/vritt|वृत्त|\bgol\b|गोल/i, 'circles'],
  [/ango?o?th|अंगूठ|अंगुष्ठ/i, 'thumb'],
  [/ungl|ungal|उंगल|उँगल|अंगुल/i, 'fingers'],
  [/dakshin[- ]?hast|दक्षिण[- ]?हस्त|दाएँ हाथ|दाएं हाथ|दाहिने हाथ|daa?ye?n haath|daa?hine haath/i, 'right hand'],
  [/vaam[- ]?hast|वाम[- ]?हस्त|बाएँ हाथ|बाएं हाथ|baa?ye?n haath/i, 'left hand'],
  [/parinalika|परिनालिका|सोलेनॉइड|सोलेनोइड|kundli|कुंडली|कुण्डली/i, 'solenoid coil'],
  [/\bphere\b|फेर/i, 'turns'],
  [/\blo(ha|he)\b|लोह/i, 'iron'],
  [/istri|इस्त्री/i, 'iron'],
  [/\bbal\b|(?<![ऀ-ॿ])बल(?![ऀ-ॿ])/i, 'force'],
  [/\bsui\b|सुई/i, 'needle'],
  [/diksoo?chak|दिक्सूचक|कम्पास|कंपास/i, 'compass'],
  [/dhruv|ध्रुव/i, 'pole poles'],
  [/uttar|उत्तर/i, 'north'],
  [/dakshin|दक्षिण/i, 'south'],
  [/kaa?tt?(i|e|ti|te)\b|काटत/i, 'never cross'],
  [/paas[- ]paas|पास-पास|पास पास/i, 'closer together'],
  [/prabal|प्रबल|शक्तिशाली|मज़बूत|मजबूत|mazboot|majboot/i, 'stronger strong'],
  [/ek ?samaa?n|एकसमान|एक समान/i, 'uniform'],
  [/samaa?ntar|समांतर|समानांतर|पार्श्व|parshv/i, 'parallel'],
  [/\bult[aie]|उल्ट|उलट|viparit|विपरीत/i, 'reverses reversed opposite'],
  [/\bdoo?r\b|दूर/i, 'farther away'],
  [/vidyunmay|विद्युन्मय|लाइव/i, 'live'],
  [/bhoo?sampark|भूसंपर्क|भू-संपर्क|अर्थिंग|अर्थ तार|अर्थ वायर|zameen|ज़मीन|जमीन/i, 'earth ground'],
  [/\bkaa?l[aie]\b|काला|काले|काली/i, 'black'],
  [/\bhar[ae]\b|(?<![ऀ-ॿ])हर[ाे](?![ऀ-ॿ])/i, 'green'],
  [/jhatka|झटका|शॉक/i, 'shock'],
  [/फ्यूज|फ़्यूज़|फ़्यूज/i, 'fuse'],
  [/laghupathan|लघुपथन|शॉर्ट|शार्ट/i, 'short circuit'],
  [/atibhaa?r|अतिभार|ओवरलोड/i, 'overloading'],
  [/pighal|पिघल/i, 'melts'],
  [/upkaran|उपकरण/i, 'appliances'],
  [/paripath|परिपथ/i, 'circuit'],
];
const NOT_ANSWER = /thank(s| you) for watching|please subscribe|like and subscribe/i;
const REPEAT = /kya bola|phir se (bolo|puchho)|repeat (the )?question|sawaal (kya|phir)|फिर से बोलो|क्या बोला/i;
const RECITED = /\b(is the process|process by which|is defined as)\b|प्रक्रिया|सांद्रता|अणु|क्षेत्र/gi;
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

// Spoken debrief. Scores and the stuck point come from code, so the model can never misstate them;
// only the one-line revision tip comes from content (node.revise) or, failing that, the model.
export async function debriefLine(chapter, rep, lang = 'en') {
  const L = lines(lang);
  const head = L.scores(rep.concept, rep.words, rep.checked);
  // A confirmed wrong idea beats a generic tip: its fix is authored and checked, so no model call.
  const wrong = rep.misconceptions?.find((m) => m.status === 'confirmed');
  if (wrong) return `${head} ${L.wrongIdea(wrong.statement)} ${wrong.fix}`;
  if (!rep.stuck) return `${head} ${L.noGap}`;
  const withStuck = `${head} ${L.stuck(rep.stuck.name)}`;
  const fallback = `${withStuck} ${L.reviseHint}`;
  const stuck = chapter.nodes.find((n) => n.id === rep.stuck.id);
  const revise = stuck && loc(stuck, 'revise', lang);
  if (revise) return `${withStuck} ${revise}`;
  const provider = judgeProvider();
  if (!provider || !stuck) return fallback;
  const style =
    lang === 'en'
      ? 'Reply with ONE sentence of simple English, at most 160 characters. Address the student as "you".'
      : `Reply with ONE sentence of simple ${langInfo(lang).name} in its own script (common English science words may stay in English), at most 160 characters. Address the student with the respectful form of "you". Use gender-neutral phrasing: no gendered verb forms for the student or for yourself.`;
  const system = `You help an Indian Class 10 student revise after a science viva on the NCERT chapter "${chapter.title}". ${style} No markdown, no scores. Name the concept, then give one concrete revision step from that NCERT chapter: a specific activity, diagram or experiment to redo or draw. Use only the chapter's own activities, no outside analogies.`;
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
    return tip ? `${withStuck} ${tip}` : fallback;
  } catch {
    return fallback;
  }
}

// Test and eval seams.
export const _internals = { groqChat, JUDGEMENT_SCHEMA, setAnthropicClient: (c) => (client = c) };
