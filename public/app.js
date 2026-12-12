// Viva client: hold-to-talk recorder, one <audio> element for server voice, the phone's own voice
// otherwise, three screens. No framework, no build step.
const $ = (id) => document.getElementById(id);
const MAX_CLIP_MS = 28_000; // speech-to-text REST rejects clips over 30 s
const WARN_SECONDS = 5; // countdown shown on the talk button before the cut
const MIN_CLIP_MS = 400; // shorter presses are accidental taps
const NUDGE_MS = 10_000;
const DEBUG = new URLSearchParams(location.search).has('debug'); // ?debug shows per-stage timings

// ---- language ----
// The student picks English or Hindi on the start screen; screen text, the examiner's lines and the
// device voice all follow it. Rules: one language per string, Hindi in Devanagari (never Latin
// script), gender-neutral, and Hindi addresses the student as "आप". Answers can be in any mix.
const STR = {
  en: {
    pill: 'Class 9–10 · Science',
    h1a: 'Explain it out loud.',
    h1b: 'See what you really understand.',
    lede: 'A 10-minute spoken science viva. Listen to each question and answer in your own words, in English, Hindi or a mix.',
    chip1: '10 minutes', chip2: 'Answer by voice', chip3: 'Hindi, English or both',
    howTitle: 'How it works',
    s1: 'Hold the button and speak', s1d: 'Explain the topic in your own words. Let go when you finish.',
    s2: 'Answer the follow-up questions', s2d: 'If an answer is weak, the next questions go back to the basics behind it.',
    s3: 'See your result', s3d: 'Two scores, the topic you found hardest, and what to revise.',
    chapter: 'Pick a chapter', begin: 'Start viva', concepts: (n) => `${n} concepts`,
    privacy: 'Your voice is used only to understand your answer. It is not saved.',
    examiner: 'Examiner', youSaid: 'You said',
    hold: 'Hold to speak', holding: 'Speaking… let go when you finish',
    typedPh: 'Demo mode: type your answer', send: 'Send',
    listening: 'Listening', thinking: 'Checking your answer', speaking: 'Listen to the question…',
    yourTurn: 'Your turn. Hold the button and speak.',
    yourTurnTyped: 'Your turn. Type your answer and press Send.',
    tooShort: 'That was too short. Keep holding the button while you speak.',
    nudge: 'Take your time. It is fine to say "I don’t know".',
    nothingHeard: '(nothing heard)',
    error: (m) => `Something went wrong: ${m}. Please try again.`,
    question: (n) => `Question ${n}`, explain: 'Explain', apply: 'Apply it',
    moveApply: 'PROBE · apply it', moveBack: (n) => `GOING BACK → ${n}`, moveNext: (n) => `NEXT → ${n}`,
    moveCheck: 'CHECKING AN IDEA', moveReadback: 'CHECKING WHAT WAS HEARD', moveStuck: (n) => `STUCK POINT · ${n}`,
    noServer: 'Could not reach the server. Please reload the page.',
    noMic: 'Microphone permission was denied. Allow the mic in your browser settings (it needs an HTTPS link). You can type your answers for now.',
    startFail: (m) => `Could not start the viva. ${m}`,
    sendFail: 'Your answer was not sent.', tryAgain: 'Please try again.',
    tooMany: 'Too many requests right now. Wait a few seconds and try again.',
    serverBusy: 'The server is busy or waking up. Wait a few seconds and try again.',
    notHeard: 'We could not make out the recording. Please speak again.',
    demoTyped: 'Demo mode: type your answers.',
    demoKeywords: 'Demo mode: answers are scored by keywords, not by the AI examiner.',
    demoBoth: 'Demo mode: type your answers; they are scored by keywords, not by the AI examiner.',
    needHttps: 'The microphone needs a secure (https://) link. Open the https link to speak; for now, type your answers.',
    noRecorder: 'This browser cannot record audio. Type your answers, or open the link in Chrome.',
    back: '← Back', secondsLeft: (n) => `${n} s left: finish your sentence`,
    offline: 'No internet connection',
    result: 'Your result', understanding: 'Understanding', ownWords: 'In your own words',
    checkedOn: (n) => `On the ${n} idea${n === 1 ? '' : 's'} checked in this viva`, notEnough: 'Not enough evidence yet',
    stuck: (n) => `Start revising here: ${n}`, noGap: 'No major gaps found.',
    feedback: 'Examiner’s feedback', map: 'Concept map', badge: 'Hardest',
    solid: 'Strong', assumed: 'Not checked (skipped after a strong answer above)', shaky: 'Weak', missing: 'Gap', not_reached: 'Not asked',
    again: 'Try again',
    student: 'Student', teacher: 'Teacher or parent',
    codePh: 'Class code (6 letters)', nickPh: 'Nickname', pinPh: '4-digit PIN', join: 'Join class',
    joinNote: 'No email or phone needed. Remember your PIN: you need it on another device.',
    emailPh: 'Email', passPh: 'Password (8+ characters)', signIn: 'Sign in', signUp: 'Create account', signOut: 'Sign out',
    classPh: 'New class name, e.g. 10A', createClass: 'Create', history: 'Past vivas', noHistory: 'No vivas yet.',
    hello: (n) => `Hi, ${n}`, classCode: 'code', checkEmail: 'Check your email to confirm the account, then sign in.',
    lesson: '2-minute lesson', learn: 'Learn the hardest topic', learning: 'Writing your lesson…',
    sources: (s) => `From Viva's checked notes: ${s}`,
    wrongIdeas: 'Wrong ideas to fix', confirmed: 'Confirmed', suspected: 'Possible',
    youSaidQ: (q) => `You said: “${q}”`,
    misconceptions: 'Misconceptions', close: 'Close',
    heatTitle: (c, ch) => `${c} · ${ch}`,
    heatSummary: (n, novel) => `${n} student${n === 1 ? '' : 's'} assessed.${novel ? ` ${novel} answer${novel === 1 ? '' : 's'} with a wrong idea not in our list.` : ''}`,
    heatEmpty: 'No vivas on this chapter yet.',
    heatCounts: (c, s, n) => `${c} of ${n} confirmed${s ? `, ${s} possible` : ''}`,
    labels: (a, d) => (a || d ? ` · you agreed ${a}, disagreed ${d}` : ''),
    evidence: 'What students said',
    agree: 'Agree', disagree: 'Disagree', noEvidence: 'No quotes recorded.',
  },
  hi: {
    pill: 'कक्षा 9–10 · विज्ञान',
    h1a: 'बोलकर समझाइए।',
    h1b: 'जानिए, असल में कितना समझ आया।',
    lede: '10 मिनट का बोलकर देने वाला विज्ञान वाइवा। हर सवाल सुनिए और अपने शब्दों में जवाब दीजिए, हिंदी, अंग्रेज़ी या दोनों में।',
    chip1: '10 मिनट', chip2: 'बोलकर जवाब', chip3: 'हिंदी, अंग्रेज़ी या दोनों',
    howTitle: 'यह कैसे काम करता है',
    s1: 'बटन दबाकर रखिए और बोलिए', s1d: 'विषय को अपने शब्दों में समझाइए। बात पूरी होने पर बटन छोड़ दीजिए।',
    s2: 'आगे के सवालों के जवाब दीजिए', s2d: 'जवाब कमज़ोर हो, तो अगले सवाल उसकी बुनियादी बातों पर आते हैं।',
    s3: 'अपना नतीजा देखिए', s3d: 'दो स्कोर, सबसे मुश्किल विषय, और क्या दोहराना है।',
    chapter: 'अध्याय चुनिए', begin: 'वाइवा शुरू करें', concepts: (n) => `${n} अवधारणाएँ`,
    privacy: 'आपकी आवाज़ सिर्फ़ जवाब समझने के लिए इस्तेमाल होती है। यह सेव नहीं होती।',
    examiner: 'परीक्षक', youSaid: 'आपने कहा',
    hold: 'दबाकर बोलिए', holding: 'बोलिए… पूरा होने पर छोड़ दीजिए',
    typedPh: 'डेमो मोड: जवाब टाइप कीजिए', send: 'भेजें',
    listening: 'सुना जा रहा है', thinking: 'जवाब जाँचा जा रहा है', speaking: 'सवाल सुनिए…',
    yourTurn: 'अब आपकी बारी। बटन दबाकर रखिए और बोलिए।',
    yourTurnTyped: 'अब आपकी बारी। जवाब टाइप कीजिए और भेजें दबाइए।',
    tooShort: 'यह बहुत छोटा था। बोलते समय बटन दबाए रखिए।',
    nudge: 'आराम से सोचिए। "पता नहीं" कहना भी ठीक है।',
    nothingHeard: '(कुछ सुनाई नहीं दिया)',
    error: (m) => `कुछ गड़बड़ हुई: ${m}। कृपया फिर से कोशिश कीजिए।`,
    question: (n) => `सवाल ${n}`, explain: 'समझाइए', apply: 'इस्तेमाल कीजिए',
    moveApply: 'जाँच · इस्तेमाल', moveBack: (n) => `पीछे चलते हैं → ${n}`, moveNext: (n) => `अगला → ${n}`,
    moveCheck: 'एक धारणा की जाँच', moveReadback: 'सुनी हुई बात की जाँच', moveStuck: (n) => `अटकने का बिंदु · ${n}`,
    noServer: 'सर्वर से जुड़ नहीं पाए। कृपया पेज दोबारा लोड कीजिए।',
    noMic: 'माइक की अनुमति नहीं मिली। ब्राउज़र की सेटिंग में माइक की अनुमति दीजिए (इसके लिए HTTPS लिंक चाहिए)। तब तक जवाब टाइप कर सकते हैं।',
    startFail: (m) => `वाइवा शुरू नहीं हो पाया। ${m}`,
    sendFail: 'आपका जवाब नहीं भेजा जा सका।', tryAgain: 'कृपया फिर से कोशिश कीजिए।',
    tooMany: 'अभी बहुत ज़्यादा अनुरोध आ रहे हैं। कुछ सेकंड रुककर फिर से कोशिश कीजिए।',
    serverBusy: 'सर्वर अभी व्यस्त है या शुरू हो रहा है। कुछ सेकंड रुककर फिर से कोशिश कीजिए।',
    notHeard: 'रिकॉर्डिंग साफ़ समझ नहीं आई। कृपया फिर से बोलिए।',
    demoTyped: 'डेमो मोड: जवाब टाइप कीजिए।',
    demoKeywords: 'डेमो मोड: जवाब AI परीक्षक के बजाय कीवर्ड से जाँचे जाते हैं।',
    demoBoth: 'डेमो मोड: जवाब टाइप कीजिए; उन्हें AI परीक्षक के बजाय कीवर्ड से जाँचा जाता है।',
    needHttps: 'माइक के लिए सुरक्षित (https://) लिंक चाहिए। बोलने के लिए https लिंक खोलिए; तब तक जवाब टाइप कर सकते हैं।',
    noRecorder: 'यह ब्राउज़र आवाज़ रिकॉर्ड नहीं कर सकता। जवाब टाइप कीजिए, या लिंक क्रोम में खोलिए।',
    back: '← वापस', secondsLeft: (n) => `${n} सेकंड बाकी: अपनी बात पूरी कीजिए`,
    offline: 'इंटरनेट कनेक्शन नहीं मिला',
    result: 'आपका नतीजा', understanding: 'समझ', ownWords: 'अपने शब्दों में',
    checkedOn: (n) => `इस वाइवा में जाँचे गए ${n} विचारों पर`, notEnough: 'अभी पर्याप्त जानकारी नहीं',
    stuck: (n) => `यहाँ से दोहराना शुरू कीजिए: ${n}`, noGap: 'कोई बड़ी कमी नहीं मिली।',
    feedback: 'परीक्षक की राय', map: 'विषयों का नक्शा', badge: 'सबसे मुश्किल',
    solid: 'पक्का', assumed: 'जाँचा नहीं (ऊपर के अच्छे जवाब के बाद छोड़ा)', shaky: 'कच्चा', missing: 'कमी', not_reached: 'पूछा नहीं',
    again: 'फिर से करें',
    student: 'विद्यार्थी', teacher: 'शिक्षक या अभिभावक',
    codePh: 'क्लास कोड (6 अक्षर)', nickPh: 'उपनाम', pinPh: '4 अंकों का पिन', join: 'क्लास से जुड़ें',
    joinNote: 'ईमेल या फ़ोन नंबर की ज़रूरत नहीं। अपना पिन याद रखिए: दूसरे डिवाइस पर इसकी ज़रूरत होगी।',
    emailPh: 'ईमेल', passPh: 'पासवर्ड (कम से कम 8 अक्षर)', signIn: 'साइन इन', signUp: 'खाता बनाएँ', signOut: 'साइन आउट',
    classPh: 'नई क्लास का नाम, जैसे 10A', createClass: 'बनाएँ', history: 'पिछले वाइवा', noHistory: 'अभी कोई वाइवा नहीं।',
    hello: (n) => `नमस्ते, ${n}`, classCode: 'कोड', checkEmail: 'खाता पक्का करने के लिए अपना ईमेल देखिए, फिर साइन इन कीजिए।',
    lesson: '2 मिनट का पाठ', learn: 'सबसे मुश्किल विषय सीखें', learning: 'आपका पाठ तैयार हो रहा है…',
    sources: (s) => `Viva के जाँचे हुए नोट्स से: ${s}`,
    wrongIdeas: 'ठीक करने लायक गलत धारणाएँ', confirmed: 'पुष्टि हुई', suspected: 'संभावित',
    youSaidQ: (q) => `आपने कहा: “${q}”`,
    misconceptions: 'गलत धारणाएँ', close: 'बंद करें',
    heatTitle: (c, ch) => `${c} · ${ch}`,
    heatSummary: (n, novel) => `${n} ${n === 1 ? 'विद्यार्थी' : 'विद्यार्थियों'} का आकलन हुआ।${novel ? ` ${novel} ${novel === 1 ? 'जवाब' : 'जवाबों'} में ऐसी गलत धारणा है जो हमारी सूची में नहीं है।` : ''}`,
    heatEmpty: 'इस अध्याय पर अभी कोई वाइवा नहीं।',
    heatCounts: (c, s, n) => `${n} में से ${c} में पुष्टि${s ? `, ${s} संभावित` : ''}`,
    labels: (a, d) => (a || d ? ` · आप सहमत ${a}, असहमत ${d}` : ''),
    evidence: 'विद्यार्थियों ने क्या कहा',
    agree: 'सहमत', disagree: 'असहमत', noEvidence: 'कोई उद्धरण दर्ज नहीं।',
  },
};
const storage = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let lang = storage.get('viva.lang') === 'hi' ? 'hi' : 'en';
const t = (key, ...args) => {
  const v = STR[lang][key] ?? STR.en[key];
  return typeof v === 'function' ? v(...args) : v;
};

function applyLang(next) {
  lang = next;
  storage.set('viva.lang', lang);
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-t-placeholder]')) el.placeholder = t(el.dataset.tPlaceholder);
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  $('talk').setAttribute('aria-label', t('hold'));
  if (!$('talk').classList.contains('rec')) $('talkLabel').textContent = t('hold');
  for (const o of $('chapter').options) o.textContent = lang === 'hi' ? o.dataset.hi : o.dataset.en;
  renderChapters();
  // Account lines are built in code, not data-t: rebuild them. An open heatmap closes (reopen = new language).
  if (me.role) {
    $('heatmap').hidden = true;
    renderAccount();
  }
  if (demoBanner) banner(demoText(), true);
}

// Which keys are missing, in words a student can read (the key names are in the README and server log).
const demoText = () => t(!health.keys.stt && !health.keys.judge ? 'demoBoth' : health.keys.stt ? 'demoKeywords' : 'demoTyped');

// "Viva" is the English word (वाइवा); Hindi voices otherwise say "विवाह" (marriage).
const forSpeech = (text) => String(text).replace(/\bviva\b/gi, lang === 'hi' ? 'वाइवा' : 'vaiva');

const player = $('player');
let health = { keys: {}, chapters: [] };
let session = null;
let me = { role: null }; // the signed-in account (declared here: applyLang() reads it at start-up)
let demoBanner = false; // the keyless demo-mode banner is showing (applyLang() re-renders it)
let stream = null;
let recorder = null;
let chunks = [];
let clipTimer = null;
let warnTimer = null; // counts down the last seconds of a clip
let nudgeTimer = null;
let recStartedAt = 0;
let releasedAt = 0; // set only for spoken turns, so typed demo answers never skew the phone metric
let busy = false;
let wakeLock = null;
let voices = []; // device TTS voices; declared before init() runs (a later `let` is in the TDZ)
let meter = null; // { ctx, analyser, buf, raf } for the live mic level ring
let turnNo = 0;
let clockTimer = null;
const VIVA_MS = 10 * 60_000; // the track fills over the 10-minute viva

init();

async function init() {
  $('begin').onclick = begin;
  $('again').onclick = () => location.reload();
  // Leave mid-viva: stop any voice and go back to the start screen (nothing is kept on the device).
  $('exit').onclick = () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    location.reload();
  };
  $('timing').hidden = !DEBUG;
  for (const b of document.querySelectorAll('[data-lang]')) b.onclick = () => applyLang(b.dataset.lang);
  applyLang(lang);
  setupTalk();
  $('typed').onsubmit = (e) => {
    e.preventDefault();
    const text = $('typedText').value.trim();
    if (!text || busy) return;
    $('typedText').value = '';
    sendTurn({ text });
  };
  warmVoices();

  try {
    health = await api('/api/health');
  } catch {
    banner(t('noServer'));
    $('begin').disabled = true;
    return;
  }
  for (const c of health.chapters) {
    const o = new Option(lang === 'hi' ? c.title_hi : c.title, c.id);
    o.dataset.en = c.title;
    o.dataset.hi = c.title_hi || c.title;
    $('chapter').append(o);
  }
  const saved = storage.get('viva.chapter');
  if (health.chapters.some((c) => c.id === saved)) $('chapter').value = saved;
  renderChapters();
  $('begin').disabled = false; // enabled only once the chapter list has loaded
  setupAccount();
  const k = health.keys;
  if (!k.stt || !k.judge) banner(demoText(), true);
}

// fetch + JSON with a readable error for any failure (network, HTML error page from a proxy, 4xx/5xx).
async function api(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new Error(t('offline'));
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(data?.error || `Server error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// A failed request as a message in the student's language, never raw server text or a status code.
// api() already translates the no-network case, which has no status.
function friendly(err) {
  if (!err.status) return err.message;
  if (err.status === 429) return t('tooMany');
  if (err.status >= 500) return t('serverBusy');
  return t('tryAgain');
}

// A failed turn: whether the answer reached the server, and what the student can do about it.
function turnError(err) {
  if (err.status === 502 && /speech/i.test(err.message)) return t('notHeard'); // the clip arrived; it could not be made out
  if (err.status === 404 || (err.status === 409 && /finished/.test(err.message))) return t('noServer'); // session gone: only a reload helps
  if (!err.status || err.status === 429 || err.status === 503) return `${t('sendFail')} ${friendly(err)}`;
  return friendly(err);
}

// ---- accounts (shown only when the server has the AI service) ----
const post = (path, body) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const accMsg = (m) => { $('accountMsg').textContent = m || ''; };
const li = (main, sub) => {
  const el = document.createElement('li');
  el.append(main);
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.append(s); }
  return el;
};

async function setupAccount() {
  me = await api('/api/me').catch(() => ({ accounts: false }));
  if (!me.accounts) return;
  $('account').hidden = false;
  const tab = (teacher) => {
    $('tabStudent').setAttribute('aria-selected', String(!teacher));
    $('tabTeacher').setAttribute('aria-selected', String(teacher));
    $('joinForm').hidden = teacher;
    $('teacherForm').hidden = !teacher;
    accMsg('');
  };
  $('tabStudent').onclick = () => tab(false);
  $('tabTeacher').onclick = () => tab(true);
  const run = (fn) => async (e) => {
    e?.preventDefault();
    accMsg('');
    try { await fn(); } catch (err) { accMsg(err.message); }
  };
  $('joinForm').onsubmit = run(async () => {
    await post('/api/auth/join', { code: $('joinCode').value, nickname: $('joinNick').value, pin: $('joinPin').value });
    await refreshAccount();
  });
  $('teacherForm').onsubmit = run(async () => {
    await post('/api/auth/login', { email: $('tEmail').value, password: $('tPass').value });
    await refreshAccount();
  });
  $('tSignup').onclick = run(async () => {
    if (!$('teacherForm').reportValidity()) return;
    const r = await post('/api/auth/signup', { email: $('tEmail').value, password: $('tPass').value });
    if (r.confirm) return accMsg(t('checkEmail'));
    await refreshAccount();
  });
  $('signOut').onclick = run(async () => { await post('/api/auth/logout', {}); await refreshAccount(); });
  $('classForm').onsubmit = run(async () => {
    await post('/api/classes', { name: $('className').value });
    $('className').value = '';
    await refreshAccount();
  });
  renderAccount();
}

async function refreshAccount() {
  me = await api('/api/me').catch(() => ({ accounts: true, role: null }));
  renderAccount();
}

async function renderAccount() {
  const signed = Boolean(me.role);
  $('signedOut').hidden = signed;
  $('signedIn').hidden = !signed;
  if (!signed) return;
  $('whoami').textContent = t('hello', me.role === 'teacher' ? me.email : me.nickname);
  $('teacherPanel').hidden = me.role !== 'teacher';
  if (me.role === 'teacher') {
    const diagChapter = health.chapters.find((c) => c.diagnosis);
    $('classList').replaceChildren(...(me.classes || []).map((c) => {
      const code = document.createElement('code');
      code.textContent = c.code;
      const row = li(c.name, `${t('classCode')} `);
      row.querySelector('small').append(code);
      if (diagChapter) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link';
        btn.textContent = t('misconceptions');
        btn.onclick = () => showHeatmap(c, diagChapter).catch((err) => accMsg(err.message));
        row.append(btn);
      }
      return row;
    }));
  }
  const vivas = await api('/api/vivas').catch(() => []);
  $('history').replaceChildren(...(vivas.length ? vivas.slice(0, 20).map((v) => li(
    `${me.role === 'teacher' ? `${v.nickname} · ` : ''}${v.chapter} · ${v.concept_score}/10, ${v.words_score}/10`,
    new Date(v.created_at).toLocaleDateString(),
  )) : [li(t('noHistory'))]));
}

// ---------- Teacher: class heatmap and one-tap labels ----------
// All text goes in via textContent: quotes are students' transcribed words, never markup.

const chapterTitle = (c) => (lang === 'hi' ? c.title_hi : c.title);

// Chapter cards drive the hidden <select>, which stays the one source of the chosen chapter.
const SUBJECT = { electricity: 'physics', photosynthesis: 'biology', life_processes: 'biology' };
const ICON = {
  physics: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  biology: '<path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15zM5 19l8-8"/>',
};
function renderChapters() {
  const box = $('chapterCards');
  if (!box || !health.chapters.length) return;
  box.replaceChildren(...health.chapters.map((c) => {
    const subject = SUBJECT[c.id] || 'biology';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `chapter-tile ${subject}`;
    b.setAttribute('aria-pressed', String($('chapter').value === c.id));
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[subject]}</svg><span class="ct"></span><span class="cm"></span>`;
    b.querySelector('.ct').textContent = chapterTitle(c).replace(/\s*\(.*\)\s*$/, '');
    b.querySelector('.cm').textContent = [chapterTitle(c).match(/\(([^)]*)\)/)?.[1], c.concepts && t('concepts', c.concepts)].filter(Boolean).join(' · ');
    b.onclick = () => {
      $('chapter').value = c.id;
      storage.set('viva.chapter', c.id);
      renderChapters();
    };
    return b;
  }));
}

async function showHeatmap(cls, chapter) {
  const h = await api(`/api/classes/${encodeURIComponent(cls.id)}/heatmap?chapter=${encodeURIComponent(chapter.id)}&lang=${lang}`);
  $('heatmap').hidden = false;
  $('evidence').hidden = true;
  $('heatClose').onclick = () => { $('heatmap').hidden = true; };
  $('heatTitle').textContent = t('heatTitle', cls.name, chapterTitle(chapter));
  $('heatSummary').textContent = h.students_assessed ? t('heatSummary', h.students_assessed, h.novel) : t('heatEmpty');
  const pct = (n) => (h.students_assessed ? `${Math.round((n / h.students_assessed) * 100)}%` : '0%');
  $('heatRows').replaceChildren(...h.rows.map((r) => {
    const row = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'heat-row';
    const name = document.createElement('span');
    name.className = 'heat-name';
    name.textContent = r.statement;
    const bar = document.createElement('span');
    bar.className = 'heat-bar';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.setProperty('--confirmed', pct(r.students_confirmed));
    bar.style.setProperty('--suspected', pct(r.students_suspected));
    const meta = document.createElement('small');
    meta.textContent = `${r.concept_name} · ${t('heatCounts', r.students_confirmed, r.students_suspected, h.students_assessed)}${t('labels', r.agree, r.disagree)}`;
    btn.append(name, bar, meta);
    btn.onclick = () => showEvidence(cls, chapter, r).catch((err) => accMsg(err.message));
    row.append(btn);
    return row;
  }));
  $('heatmap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function showEvidence(cls, chapter, row) {
  const qs = `chapter=${encodeURIComponent(chapter.id)}&misconception=${encodeURIComponent(row.misconception_id)}`;
  const list = await api(`/api/classes/${encodeURIComponent(cls.id)}/diagnoses?${qs}`);
  $('evidence').hidden = false;
  $('evidenceTitle').textContent = t('evidence');
  const quoted = list.filter((d) => d.quote);
  $('evidenceList').replaceChildren(...(quoted.length ? quoted.map((d) => {
    const item = document.createElement('li');
    const who = document.createElement('strong');
    who.textContent = d.nickname;
    const q = document.createElement('q');
    q.textContent = d.quote;
    const actions = document.createElement('span');
    actions.className = 'label-actions';
    for (const verdict of ['agree', 'disagree']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn ${verdict}`;
      b.textContent = t(verdict);
      b.setAttribute('aria-pressed', String(d.label === verdict));
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api(`/api/diagnoses/${encodeURIComponent(d.id)}/label`, {
            method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verdict }),
          });
          for (const other of actions.children) other.setAttribute('aria-pressed', String(other === b));
        } catch (err) {
          accMsg(err.message);
        } finally {
          b.disabled = false;
        }
      };
      actions.append(b);
    }
    item.append(who, q, actions);
    return item;
  }) : [li(t('noEvidence'))]));
}

async function learn(rep) {
  $('learn').disabled = true;
  $('lessonText').textContent = t('learning');
  try {
    const r = await post('/api/lesson', { chapter: session.chapter, concept: rep.stuck.id, lang });
    if (r.refused) {
      $('lessonText').textContent = r.reason;
      return;
    }
    $('lessonText').textContent = r.lesson;
    $('practice').replaceChildren(...r.practice.map((q) => { const el = document.createElement('li'); el.textContent = q; return el; }));
    $('lessonSrc').textContent = t('sources', r.sources.map((s) => `${s.concept} (${s.kind})`).join(', '));
    examinerSays(r.lesson, r.audio, null, () => {});
  } catch (err) {
    $('lessonText').textContent = t('error', err.message);
    $('learn').disabled = false;
  }
}

function banner(msg, demo = false) {
  demoBanner = demo;
  $('banner').textContent = msg;
  $('banner').hidden = false;
}

function show(id) {
  for (const s of ['start', 'room', 'result']) $(s).hidden = s !== id;
}

function status(msg, thinking = false) {
  $('status').textContent = msg;
  $('status').classList.toggle('thinking', thinking);
}

// A silent WAV played inside the first tap unlocks <audio> for the session on Chrome and iOS.
function silentWav() {
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

async function begin() {
  $('begin').disabled = true;
  player.src = silentWav();
  player.play().catch(() => {});
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('')); // unlock on iOS

  let voiceInput = false;
  if (health.keys.stt && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      setupRecorder();
      setupMeter();
      voiceInput = true;
    } catch {
      banner(t('noMic'));
    }
  } else if (health.keys.stt) {
    banner(t(window.isSecureContext ? 'noRecorder' : 'needHttps')); // say why answers are typed
  }
  $('talk').hidden = !voiceInput;
  $('typed').hidden = voiceInput;

  try {
    session = await api('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chapter: $('chapter').value, lang }),
    });
  } catch (err) {
    releaseMic();
    banner(t('startFail', friendly(err)));
    $('begin').disabled = false;
    return;
  }
  keepAwake();
  show('room');
  startClock();
  showMove(null);
  examinerSays(session.say, session.audio, session.node && { ...session.node, name: session.nodeName });
}

function setupRecorder() {
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    chunks = [];
    if (performance.now() - recStartedAt < MIN_CLIP_MS || blob.size < 1500) {
      releasedAt = 0;
      status(t('tooShort'));
      return;
    }
    sendTurn({ blob });
  };
}

function releaseMic() {
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = null;
  recorder = null;
  meterStop();
  meter?.ctx.close().catch(() => {});
  meter = null;
}

// Live mic level: an analyser on the same stream drives the --lvl ring while recording.
function setupMeter() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    meter = { ctx, analyser, buf: new Uint8Array(analyser.fftSize), raf: 0 };
  } catch {
    meter = null; // purely visual; recording works without it
  }
}

function meterStart() {
  if (!meter) return;
  meter.ctx.resume?.().catch(() => {});
  const btn = $('talk');
  const tick = () => {
    meter.analyser.getByteTimeDomainData(meter.buf);
    let sum = 0;
    for (const v of meter.buf) sum += (v - 128) ** 2;
    const rms = Math.sqrt(sum / meter.buf.length) / 128;
    btn.style.setProperty('--lvl', Math.min(1, rms * 4).toFixed(3));
    meter.raf = requestAnimationFrame(tick);
  };
  tick();
}

function meterStop() {
  if (meter) cancelAnimationFrame(meter.raf);
  $('talk').style.setProperty('--lvl', '0');
}

function startClock() {
  const t0 = Date.now();
  const draw = () => {
    const ms = Date.now() - t0;
    const s = Math.floor(ms / 1000);
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('trackFill').style.width = `${Math.min(100, (ms / VIVA_MS) * 100)}%`;
  };
  draw();
  clockTimer = setInterval(draw, 1000);
}

function setupTalk() {
  const btn = $('talk');
  const start = () => {
    if (!recorder || busy || recorder.state === 'recording') return;
    player.pause();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    clearTimeout(nudgeTimer);
    chunks = [];
    recStartedAt = performance.now();
    recorder.start(250);
    meterStart();
    btn.classList.add('rec');
    btn.setAttribute('aria-pressed', 'true');
    $('talkLabel').textContent = t('holding');
    clipTimer = setTimeout(stop, MAX_CLIP_MS);
    // The clip is cut at MAX_CLIP_MS: count down the last seconds so the student can finish the sentence.
    let left = WARN_SECONDS;
    const tick = () => {
      if (recorder?.state !== 'recording') return;
      $('talkLabel').textContent = t('secondsLeft', left);
      left -= 1;
      if (left > 0) warnTimer = setTimeout(tick, 1000);
    };
    warnTimer = setTimeout(tick, MAX_CLIP_MS - WARN_SECONDS * 1000);
  };
  const stop = () => {
    clearTimeout(clipTimer);
    clearTimeout(warnTimer);
    if (!recorder || recorder.state !== 'recording') return;
    releasedAt = performance.now();
    recorder.stop();
    meterStop();
    btn.classList.remove('rec');
    btn.setAttribute('aria-pressed', 'false');
    $('talkLabel').textContent = t('hold');
  };

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // Capture the pointer so a finger drifting off the button does not cut the answer short.
    btn.setPointerCapture?.(e.pointerId);
    start();
  });
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('lostpointercapture', stop);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  // Keyboard: hold Space or Enter.
  btn.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      start();
    }
  });
  btn.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') stop();
  });
  // Leaving the app mid-answer stops the recording instead of recording the pocket.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (session && !$('room').hidden) keepAwake();
  });
}

async function sendTurn({ blob, text }) {
  busy = true;
  $('talk').disabled = true;
  status(blob ? t('listening') : t('thinking'), true);
  const fd = new FormData();
  fd.append('session', session.id);
  if (blob) fd.append('file', blob, blob.type.includes('mp4') ? 'clip.m4a' : 'clip.webm');
  else fd.append('text', text);
  try {
    const data = await api('/api/turn', { method: 'POST', body: fd });
    $('heard').textContent = data.transcript || t('nothingHeard');
    const ms = data.ms || {};
    $('timing').textContent = `stt ${ms.stt ?? '-'} · judge ${ms.judge ?? '-'} · server ${ms.total ?? '-'} ms`;
    showMove(data.move, data.nodeName);
    if (data.done) examinerSays(data.say, data.audio, null, () => showResult(data.report, data.say));
    else examinerSays(data.say, data.audio, data.node && { ...data.node, name: data.nodeName });
  } catch (err) {
    releasedAt = 0;
    if (err.status === 409 && /in progress/.test(err.message)) return; // the first request is still running
    status(turnError(err));
    busy = false;
    $('talk').disabled = false;
  }
}

// The examiner's move as an on-screen label: probing, going back to a prerequisite, moving on,
// checking a suspected wrong idea, or (at the end) the stuck point. Going back also flashes the track.
function showMove(move, toName) {
  const el = $('move');
  let text = '';
  let tone = '';
  if (move?.kind === 'finish') {
    if (move.stuck) [text, tone] = [t('moveStuck', move.stuck), 'stuck'];
  } else if (move?.kind === 'diagnose' || move?.kind === 'probe') [text, tone] = [t('moveCheck'), 'check'];
  else if (move?.kind === 'readback') [text, tone] = [t('moveReadback'), 'check'];
  else if (move?.transition === 'descend') [text, tone] = [t('moveBack', toName), 'back'];
  else if (move?.transition === 'apply') [text, tone] = [t('moveApply'), 'probe'];
  else if (move?.transition === 'sibling') [text, tone] = [t('moveNext', toName), 'next'];
  el.hidden = !text;
  if (!text) return;
  el.textContent = text;
  el.className = `move ${tone}`;
  void el.offsetWidth; // restart the entry animation
  el.classList.add('in');
  if (tone === 'back') {
    const fill = $('trackFill');
    fill.classList.remove('flash');
    void fill.offsetWidth;
    fill.classList.add('flash');
  }
}

function examinerSays(text, audioB64, node, onEnd) {
  const say = $('say');
  say.textContent = text;
  say.classList.remove('fresh');
  void say.offsetWidth; // restart the fade-in for each new line
  say.classList.add('fresh');
  $('examinerCard').classList.add('speaking');
  if (node) {
    turnNo += 1;
    $('turnNo').textContent = t('question', turnNo);
    $('nodeName').textContent = node.name || node.id.replace(/_/g, ' ');
    $('phase').textContent = node.phase === 'apply' ? t('apply') : t('explain');
  }
  const done = () => {
    $('examinerCard').classList.remove('speaking');
    busy = false;
    $('talk').disabled = false;
    if (onEnd) {
      status('');
      onEnd();
    } else {
      status(t($('talk').hidden ? 'yourTurnTyped' : 'yourTurn'));
      armNudge();
    }
  };
  status(t('speaking'));
  if (!audioB64) {
    speakOnDevice(text, done);
    return;
  }
  player.src = `data:audio/mpeg;base64,${audioB64}`;
  player.onended = done;
  player.onerror = done;
  player.play().then(reportLatency).catch(done);
}

// Mic release -> first examiner sound, the delay a student actually feels. Sent to /api/stats.
function reportLatency() {
  if (!releasedAt || !session) return;
  const ms = Math.round(performance.now() - releasedAt);
  releasedAt = 0;
  $('timing').textContent += ` · release to voice ${ms} ms`;
  fetch('/api/metric', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: session.id, kind: 'phone_release_to_voice', ms }),
  }).catch(() => {});
}

// ---- the phone's own voice ----
// Chrome fills getVoices() asynchronously; without warming, the first line can come out in the
// default English voice.
function warmVoices() {
  if (!('speechSynthesis' in window)) return;
  const load = () => (voices = speechSynthesis.getVoices());
  load();
  speechSynthesis.addEventListener?.('voiceschanged', load);
}

function pickVoice() {
  if (!voices.length) voices = speechSynthesis.getVoices();
  // A voice in the chosen language: Hindi -> hi-IN; English -> Indian English first, then any English.
  // Within a language, natural/neural voices (Edge "Online (Natural)", Chrome "Google …") beat old
  // robotic local ones (e.g. Windows Kalpana).
  const score = (v) => {
    const l = (v.lang || '').replace('_', '-');
    const base = lang === 'hi'
      ? (l === 'hi-IN' ? 30 : l.startsWith('hi') ? 20 : 0)
      : (l === 'en-IN' ? 30 : l === 'en-GB' || l === 'en-US' ? 20 : l.startsWith('en') ? 10 : 0);
    return base && base + (/natural|neural|online|google/i.test(v.name) ? 5 : 0);
  };
  return voices.filter(score).sort((a, b) => score(b) - score(a))[0] || null;
}

function speakOnDevice(text, done) {
  if (!('speechSynthesis' in window)) return done();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(forSpeech(text));
  const voice = pickVoice();
  if (voice) u.voice = voice;
  u.lang = voice?.lang || (lang === 'hi' ? 'hi-IN' : 'en-IN');
  u.rate = 0.95;
  let finished = false;
  const end = () => {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    done();
  };
  u.onend = end;
  u.onerror = end;
  u.onstart = reportLatency;
  // Some Android builds never fire onend; release the button after a length-based estimate.
  const guard = setTimeout(end, 2000 + text.length * 90);
  speechSynthesis.speak(u);
}

// ---- small comforts ----
function armNudge() {
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => status(t('nudge')), NUDGE_MS);
}

// Keep the screen on during the viva (a 10-minute session otherwise dims and locks the phone).
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    // not supported or denied; harmless
  }
}

// Named wrong ideas, most certain first (server order). Cleared ones are left out: nothing to fix.
// Everything goes in via textContent: quotes are the student's transcribed words, never markup.
function renderWrongIdeas(list) {
  const items = list.filter((m) => m.status === 'confirmed' || m.status === 'suspected');
  $('wrongCard').hidden = items.length === 0;
  $('wrongList').replaceChildren(
    ...items.map((m) => {
      const li = document.createElement('li');
      li.className = m.status;
      const head = document.createElement('div');
      head.className = 'wrong-head';
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = t(m.status);
      const statement = document.createElement('strong');
      statement.textContent = m.statement;
      head.append(chip, statement);
      li.append(head);
      if (m.quote) {
        const q = document.createElement('p');
        q.className = 'quote';
        q.textContent = t('youSaidQ', m.quote);
        li.append(q);
      }
      const fix = document.createElement('p');
      fix.className = 'fix';
      fix.textContent = m.fix;
      li.append(fix);
      return li;
    }),
  );
}

function showResult(rep, debrief) {
  clearTimeout(nudgeTimer);
  releaseMic();
  wakeLock?.release().catch(() => {});
  clearInterval(clockTimer);
  show('result');
  // The score covers only concepts actually answered; with none, there is no score to show.
  const none = rep.checked === 0;
  $('concept').textContent = none ? '–' : rep.concept;
  $('checkedNote').textContent = rep.checked === undefined ? '' : none ? t('notEnough') : t('checkedOn', rep.checked);
  $('words').textContent = rep.words;
  // Rings fill after first paint so the transition runs.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $('conceptRing').style.setProperty('--pct', String((Number(rep.concept) || 0) * 10));
    $('wordsRing').style.setProperty('--pct', String((Number(rep.words) || 0) * 10));
  }));
  $('stuck').textContent = rep.stuck ? t('stuck', rep.stuck.name) : t('noGap');
  $('stuck').classList.toggle('clear', !rep.stuck);
  $('debrief').textContent = debrief;
  renderWrongIdeas(rep.misconceptions ?? []);
  $('lessonCard').hidden = !(rep.stuck && me.role === 'student');
  $('learn').onclick = () => learn(rep);
  const label = (st) => t(st) ?? st;
  // The server sends the chain in concept-graph order (parent before its prerequisites), so keep
  // that order and indent by depth; sorting by depth would split prerequisites from their parent.
  $('chain').replaceChildren(
    ...rep.chain
      .filter((c) => c.depth !== null)
      .map((c, i) => {
        const li = document.createElement('li');
        li.style.animationDelay = `${i * 70}ms`;
        li.className = c.status + (rep.stuck?.id === c.id ? ' stuckpoint' : '');
        if (rep.stuck?.id === c.id) li.dataset.badge = t('badge');
        li.style.marginLeft = `${c.depth * 16}px`;
        li.textContent = c.name;
        const s = document.createElement('small');
        s.textContent = label(c.status);
        li.append(s);
        return li;
      }),
  );
}
