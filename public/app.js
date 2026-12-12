// Viva client: hold-to-talk recorder, one <audio> element for server voice, the phone's own voice
// otherwise, three screens. No framework, no build step.
import { STR, LANGUAGES } from './strings.js';
const $ = (id) => document.getElementById(id);
const MAX_CLIP_MS = 28_000; // speech-to-text REST rejects clips over 30 s
const WARN_SECONDS = 5; // countdown shown on the talk button before the cut
const MIN_CLIP_MS = 400; // shorter presses are accidental taps
// One-tap talking: the answer is sent after this much quiet once the student has spoken; if nothing is
// said for NO_SPEECH_MS the recording is dropped (nothing sent). The level threshold follows the room noise.
const SILENCE_MS = 1800;
const NO_SPEECH_MS = 20_000; // thinking time before the mic closes with nothing sent
const SPEECH_MIN_MS = 400; // this much voice before a clip counts as speech (a cough or a click does not)
const NUDGE_MS = 10_000;
const DEBUG = new URLSearchParams(location.search).has('debug'); // ?debug shows per-stage timings

// ---- language ----
// The student picks one of 11 languages on the start screen for the voice: the examiner's spoken lines
// (and their caption) and the device voice follow it. Screen text stays English whatever is picked.
// Answers can be in any mix.
const LANG = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));
// The voice picker offers only the languages whose chapter questions are written and checked (English,
// Hindi). The others would ask the chapter questions in English with the small lines in another language.
const VOICE_LANGS = LANGUAGES.filter((l) => l.checked);
const storage = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let lang = VOICE_LANGS.some((l) => l.code === storage.get('viva.lang')) ? storage.get('viva.lang') : 'en';
const t = (key, ...args) => {
  const v = STR.en[key];
  return typeof v === 'function' ? v(...args) : v;
};

function applyLang(next) {
  lang = next;
  storage.set('viva.lang', lang);
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-t-placeholder]')) el.placeholder = t(el.dataset.tPlaceholder);
  renderLangPicker();
  $('draftNote').hidden = true; // the picker lists languages by name only, with no checked/draft labels
  $('exit').setAttribute('aria-label', t('leave'));
  $('exit').title = t('leave');
  $('talk').setAttribute('aria-label', t('hold'));
  if (!$('talk').classList.contains('rec')) $('talkLabel').textContent = t('hold');
  for (const o of $('chapter').options) {
    const c = health.chapters.find((ch) => ch.id === o.value);
    if (c) o.textContent = chapterTitle(c);
  }
  renderChapters();
  // Account lines are built in code, not data-t: rebuild them. An open heatmap closes (reopen = new language).
  if (me.role) {
    $('heatmap').hidden = true;
    renderAccount();
  }
  if (demoBanner) banner(demoText(), true);
}

// One <select> with all 11 languages by their own names.
function renderLangPicker() {
  const pick = $('langPick');
  pick.setAttribute('aria-label', t('language'));
  pick.replaceChildren(...VOICE_LANGS.map((l) => new Option(l.name, l.code, false, l.code === lang)));
}

// Which keys are missing, in words a student can read (the key names are in the README and server log).
const demoText = () => t(!health.keys.stt && !health.keys.judge ? 'demoBoth' : health.keys.stt ? 'demoKeywords' : 'demoTyped');

// "Viva" is the English word; each language has its own spelling (Hindi voices read "विवा" as "विवाह").
const forSpeech = (text) => String(text).replace(/\bviva\b/gi, LANG[lang].viva);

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
let vad = null; // one-tap voice detector state: { t0, last, floor, speechMs, silenceMs, heard }
let talkStart = () => {}; // set by setupTalk(); hands-free mode calls it after each question
let talkStop = () => {};
let discardClip = false; // the clip being stopped had no speech: drop it, send nothing
let trail = []; // the path so far in the viva room: [{ id, name, depth }]
let wakeLock = null;
let voices = []; // device TTS voices; declared before init() runs (a later `let` is in the TDZ)
let meter = null; // { ctx, analyser, buf, raf } for the live mic level ring
let turnNo = 0;
let clockTimer = null;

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
  $('langPick').onchange = (e) => applyLang(e.target.value);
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
  for (const c of health.chapters) $('chapter').append(new Option(chapterTitle(c), c.id));
  const saved = storage.get('viva.chapter');
  // No saved pick: start on Photosynthesis (the server's default too), not on whichever file sorts first.
  const first = [saved, 'photosynthesis'].find((id) => health.chapters.some((c) => c.id === id));
  if (first) $('chapter').value = first;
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

// The title in the screen language when the chapter has one, else English.
const chapterTitle = (c) => c.title;

// Chapter cards drive the hidden <select>, which stays the one source of the chosen chapter.
// The start screen shows the whole NCERT Class 10 Science book, grouped by subject in book order:
// chapters with content are buttons; the rest are marked "Coming soon" and cannot be picked.
// Rows: [NCERT chapter number, content id, English title, Hindi title].
const SYLLABUS = [
  ['chemistry', [
    [1, 'chemical_reactions', 'Chemical Reactions and Equations', 'रासायनिक अभिक्रियाएँ एवं समीकरण'],
    [2, 'acids_bases_salts', 'Acids, Bases and Salts', 'अम्ल, क्षारक एवं लवण'],
    [3, 'metals_nonmetals', 'Metals and Non-metals', 'धातु एवं अधातु'],
    [4, 'carbon_compounds', 'Carbon and its Compounds', 'कार्बन एवं इसके यौगिक'],
  ]],
  ['biology', [
    [5, 'life_processes', 'Life Processes', 'जैव प्रक्रम'],
    [5, 'photosynthesis', 'Photosynthesis', 'प्रकाश संश्लेषण', 'part'], // a topic inside Life Processes
    [6, 'control_coordination', 'Control and Coordination', 'नियंत्रण एवं समन्वय'],
    [7, 'reproduction', 'How do Organisms Reproduce?', 'जीव जनन कैसे करते हैं?'],
    [8, 'heredity', 'Heredity', 'आनुवंशिकता'],
    [13, 'our_environment', 'Our Environment', 'हमारा पर्यावरण'],
  ]],
  ['physics', [
    [9, 'light', 'Light: Reflection and Refraction', 'प्रकाश: परावर्तन तथा अपवर्तन'],
    [10, 'human_eye', 'The Human Eye and the Colourful World', 'मानव नेत्र तथा रंगबिरंगा संसार'],
    [11, 'electricity', 'Electricity', 'विद्युत'],
    [12, 'magnetic_effects', 'Magnetic Effects of Electric Current', 'विद्युत धारा के चुंबकीय प्रभाव'],
  ]],
];
const SUBJECT = Object.fromEntries(SYLLABUS.flatMap(([subject, rows]) => rows.map((r) => [r[1], subject])));
const ICON = {
  physics: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  chemistry: '<path d="M9 3h6M10 3v6l-5.6 9.8A1.5 1.5 0 0 0 5.7 21h12.6a1.5 1.5 0 0 0 1.3-2.2L14 9V3M7.5 15h9"/>',
  biology: '<path d="M5 19c0-8 5-14 15-15-1 10-7 15-15 15zM5 19l8-8"/>',
};
function chapterTile(c, no, part = '') {
  const subject = SUBJECT[c.id] || 'biology';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `chapter-tile ${subject}`;
  b.setAttribute('aria-pressed', String($('chapter').value === c.id));
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[subject]}</svg><span class="ct"></span><span class="cm"></span>`;
  b.querySelector('.ct').textContent = chapterTitle(c).replace(/\s*\(.*\)\s*$/, '');
  b.querySelector('.cm').textContent = [no && t(part ? 'partOf' : 'chapterNo', no), c.concepts && t('concepts', c.concepts)].filter(Boolean).join(' · ');
  // Questions not written in this language yet: the server asks them in English. Say so before the start.
  if (c.langs && !c.langs.includes(lang)) {
    const note = document.createElement('span');
    note.className = 'cn';
    note.textContent = t('qEnglish');
    b.append(note);
  }
  b.onclick = () => {
    $('chapter').value = c.id;
    storage.set('viva.chapter', c.id);
    renderChapters();
  };
  return b;
}
// Chapters without content yet: one compact line each, so the start button stays near the top on a phone.
function soonList(rows) {
  const p = document.createElement('p');
  p.className = 'soon-list';
  const label = document.createElement('span');
  label.className = 'soon-label';
  label.textContent = t('soon');
  p.append(label, ...rows.map(([no, , en]) => {
    const chip = document.createElement('span');
    chip.className = 'soon-chip';
    chip.textContent = `${no}. ${en}`;
    return chip;
  }));
  return p;
}
function renderChapters() {
  const box = $('chapterCards');
  if (!box || !health.chapters.length) return;
  const ready = new Map(health.chapters.map((c) => [c.id, c]));
  const listed = new Set(Object.keys(SUBJECT));
  box.replaceChildren(...SYLLABUS.map(([subject, rows]) => {
    const group = document.createElement('section');
    group.className = 'subject';
    const head = document.createElement('h3');
    head.className = `subject-head ${subject}`;
    head.textContent = t(subject);
    const grid = document.createElement('div');
    grid.className = 'subject-grid';
    const tiles = rows.filter(([, id]) => ready.has(id)).map(([no, id, , , part]) => chapterTile(ready.get(id), no, part));
    // A chapter file the book list does not name yet still shows, under its subject (biology if unknown).
    for (const c of health.chapters) if (!listed.has(c.id) && (SUBJECT[c.id] || 'biology') === subject) tiles.push(chapterTile(c));
    grid.replaceChildren(...tiles);
    const soon = rows.filter(([, id]) => !ready.has(id));
    group.append(head, ...(tiles.length ? [grid] : []), ...(soon.length ? [soonList(soon)] : []));
    return group;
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
  setProgress(session.progress);
  showMove(null);
  trail = [];
  trackPath(session.node, session.nodeName, 0);
  examinerSays(session.say, session.audio, session.node && { ...session.node, name: session.nodeName });
}

function setupRecorder() {
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    chunks = [];
    if (discardClip) {
      discardClip = false;
      status(t('noSpeech'));
      armNudge();
      return;
    }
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
    if (vad) vadStep(rms);
    meter.raf = requestAnimationFrame(tick);
  };
  tick();
}

function meterStop() {
  if (meter) cancelAnimationFrame(meter.raf);
  $('talk').style.setProperty('--lvl', '0');
}

// The track shows how far the viva is, by answers (not minutes): the server sends { answers, max, done }.
// The length depends on the student's answers, so a clock-based bar ran out before slower vivas ended.
function setProgress(p) {
  if (!p) return;
  const pct = p.done ? 100 : Math.min(100, (p.answers / Math.max(1, p.max)) * 100);
  $('trackFill').style.width = `${pct}%`;
}

function startClock() {
  const t0 = Date.now();
  const draw = () => {
    const ms = Date.now() - t0;
    const s = Math.floor(ms / 1000);
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  draw();
  clockTimer = setInterval(draw, 1000);
}

// Voice detector for one-tap talking. floor tracks the background noise (drops at once, rises slowly),
// so a noisy hall raises the bar instead of keeping the mic open forever.
function vadStep(rms) {
  const now = performance.now();
  const dt = Math.min(100, now - vad.last);
  vad.last = now;
  vad.floor = rms < vad.floor ? rms : vad.floor + (rms - vad.floor) * 0.002;
  const speaking = rms > Math.max(0.03, vad.floor * 2 + 0.02);
  if (speaking) {
    vad.speechMs += dt;
    vad.silenceMs = 0;
    if (vad.speechMs >= SPEECH_MIN_MS) vad.heard = true;
  } else {
    vad.silenceMs += dt;
  }
  $('talk').style.setProperty('--quiet', vad.heard ? Math.min(1, vad.silenceMs / SILENCE_MS).toFixed(3) : '0');
  if (vad.heard && vad.silenceMs >= SILENCE_MS) talkStop();
  else if (!vad.heard && now - vad.t0 >= NO_SPEECH_MS) talkStop({ discard: true });
}

// A short tone and a buzz when the mic opens and closes: the student knows without looking.
function cue(open) {
  navigator.vibrate?.(open ? 25 : [15, 40, 15]);
  const ctx = meter?.ctx;
  if (!ctx) return;
  try {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t0 = ctx.currentTime;
    o.frequency.setValueAtTime(open ? 660 : 880, t0);
    o.frequency.exponentialRampToValueAtTime(open ? 990 : 520, t0 + 0.12);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + 0.18);
  } catch {
    // purely a cue
  }
}

function setupTalk() {
  const btn = $('talk');
  const start = () => {
    if (!recorder || busy || recorder.state === 'recording') return;
    player.pause();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    clearTimeout(nudgeTimer);
    chunks = [];
    discardClip = false;
    recStartedAt = performance.now();
    recorder.start(250);
    vad = meter ? { t0: recStartedAt, last: recStartedAt, floor: 1, speechMs: 0, silenceMs: 0, heard: false } : null;
    meterStart();
    cue(true);
    btn.classList.add('rec');
    btn.setAttribute('aria-pressed', 'true');
    $('talkLabel').textContent = t('holding');
    status('');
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
  // stop() sends the answer; stop({ discard: true }) drops a clip in which nobody spoke.
  const stop = ({ discard = false } = {}) => {
    clearTimeout(clipTimer);
    clearTimeout(warnTimer);
    if (!recorder || recorder.state !== 'recording') return;
    discardClip = discard;
    releasedAt = discard ? 0 : performance.now();
    vad = null;
    recorder.stop();
    meterStop();
    cue(false);
    btn.classList.remove('rec');
    btn.style.setProperty('--quiet', '0');
    btn.setAttribute('aria-pressed', 'false');
    $('talkLabel').textContent = t('hold');
  };
  talkStart = start;
  talkStop = stop;
  // A tap while listening sends now, unless no speech was heard yet: then nothing is sent (no noise as an answer).
  const toggle = () => (recorder?.state === 'recording' ? stop({ discard: Boolean(vad && !vad.heard) }) : start());

  // The mic opens by itself after each question and a pause sends the answer. A tap sends early, or
  // opens the mic again after it closed on silence.
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    toggle();
  });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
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
    setProgress(data.progress);
    if (data.done) {
      // The result shows at once; the closing line keeps playing over it instead of ~30 s of waiting.
      showResult(data.report, data.say);
      speakDebrief(data.say, data.audio);
    } else {
      trackPath(data.node, data.nodeName, data.depth);
      examinerSays(data.say, data.audio, data.node && { ...data.node, name: data.nodeName });
    }
  } catch (err) {
    releasedAt = 0;
    if (err.status === 409 && /in progress/.test(err.message)) return; // the first request is still running
    status(turnError(err));
    busy = false;
    $('talk').disabled = false;
  }
}

// The path so far: each concept asked, in order. A step to a deeper concept (a basic behind the last
// answer) is marked, so the adaptive routing is visible while it happens.
function trackPath(node, name, depth) {
  if (!node) return;
  const last = trail[trail.length - 1];
  if (last?.id !== node.id) trail.push({ id: node.id, name: name || node.id.replace(/_/g, ' '), depth: depth ?? 0 });
  const list = $('trail');
  list.replaceChildren(
    ...trail.map((step, i) => {
      const li = document.createElement('li');
      const now = i === trail.length - 1;
      li.className = `${now ? 'now' : 'done'}${i > 0 && step.depth > trail[i - 1].depth ? ' down' : ''}`;
      if (now) li.setAttribute('aria-current', 'step');
      li.textContent = step.name;
      return li;
    }),
  );
  $('trailWrap').hidden = false;
  list.scrollLeft = list.scrollWidth; // phones: keep the current step in view
}

// The closing line, spoken over the result screen; the feedback card shows it is playing.
function speakDebrief(text, audioB64) {
  const card = $('debriefCard');
  card.classList.add('speaking');
  const end = () => card.classList.remove('speaking');
  if (!audioB64) return speakOnDevice(text, end);
  player.src = `data:audio/mpeg;base64,${audioB64}`;
  player.onended = end;
  player.onerror = end;
  player.play().catch(end);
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
      if (!$('talk').hidden && !$('room').hidden) setTimeout(() => talkStart(), 350); // listen without a tap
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
  // A voice in the chosen language: Indian locale first (hi-IN, ta-IN, ...); English -> Indian English
  // first, then any English.
  // Within a language, natural/neural voices (Edge "Online (Natural)", Chrome "Google …") beat old
  // robotic local ones (e.g. Windows Kalpana).
  const score = (v) => {
    const l = (v.lang || '').replace('_', '-');
    const want = LANG[lang].bcp47;
    const base = lang !== 'en'
      ? (l === want ? 30 : l.startsWith(lang) ? 20 : 0)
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
  u.lang = voice?.lang || LANG[lang].bcp47;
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
  $('reviseCard').classList.toggle('clear', !rep.stuck);
  $('reviseStep').textContent = rep.stuck?.revise || '';
  $('reviseStep').hidden = !rep.stuck?.revise;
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
