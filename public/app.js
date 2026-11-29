// Viva client: hold-to-talk recorder, one <audio> element for server voice, the phone's own voice
// otherwise, three screens. No framework, no build step.
const $ = (id) => document.getElementById(id);
const MAX_CLIP_MS = 28_000; // speech-to-text REST rejects clips over 30 s
const MIN_CLIP_MS = 400; // shorter presses are accidental taps
const NUDGE_MS = 10_000;
const DEBUG = new URLSearchParams(location.search).has('debug'); // ?debug shows per-stage timings

const player = $('player');
let health = { keys: {}, chapters: [] };
let session = null;
let stream = null;
let recorder = null;
let chunks = [];
let clipTimer = null;
let nudgeTimer = null;
let recStartedAt = 0;
let releasedAt = 0; // set only for spoken turns, so typed demo answers never skew the phone metric
let busy = false;
let wakeLock = null;
let voices = []; // device TTS voices; declared before init() runs (a later `let` is in the TDZ)

init();

async function init() {
  $('begin').onclick = begin;
  $('again').onclick = () => location.reload();
  $('timing').hidden = !DEBUG;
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
    banner('Server se connect nahi ho paaya. Page reload karo.');
    $('begin').disabled = true;
    return;
  }
  for (const c of health.chapters) $('chapter').append(new Option(c.title, c.id));
  const k = health.keys;
  if (!k.stt || !k.judge) {
    banner(`Key not set: ${k.stt ? '' : 'speech-to-text (GROQ_API_KEY), so answers are typed. '}${k.judge ? '' : 'Judge (GROQ_API_KEY), so demo mode scores answers by keywords.'}`);
  }
}

// fetch + JSON with a readable error for any failure (network, HTML error page from a proxy, 4xx/5xx).
async function api(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new Error('Internet connection nahi mila');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(data?.error || `Server error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function banner(msg) {
  $('banner').textContent = msg;
  $('banner').hidden = false;
}

function show(id) {
  for (const s of ['start', 'room', 'result']) $(s).hidden = s !== id;
}

function status(msg) {
  $('status').textContent = msg;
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
      voiceInput = true;
    } catch {
      banner('Mic ki permission nahi mili. Browser settings mein mic allow karo (HTTPS link chahiye). Tab tak jawaab type karo.');
    }
  }
  $('talk').hidden = !voiceInput;
  $('typed').hidden = voiceInput;

  try {
    session = await api('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chapter: $('chapter').value }),
    });
  } catch (err) {
    releaseMic();
    banner(`Viva shuru nahi ho paaya: ${err.message}. Phir se try karo.`);
    $('begin').disabled = false;
    return;
  }
  keepAwake();
  show('room');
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
      status('Bahut chhota tha. Button dabaa ke rakho jab tak bol rahe ho.');
      return;
    }
    sendTurn({ blob });
  };
}

function releaseMic() {
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = null;
  recorder = null;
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
    btn.classList.add('rec');
    btn.setAttribute('aria-pressed', 'true');
    $('talkLabel').textContent = 'Bol rahe ho... chhodo jab ho jaaye';
    clipTimer = setTimeout(stop, MAX_CLIP_MS);
  };
  const stop = () => {
    clearTimeout(clipTimer);
    if (!recorder || recorder.state !== 'recording') return;
    releasedAt = performance.now();
    recorder.stop();
    btn.classList.remove('rec');
    btn.setAttribute('aria-pressed', 'false');
    $('talkLabel').textContent = 'Dabaa ke bolo';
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
  status(blob ? 'Sun raha hoon...' : 'Soch raha hoon...');
  const fd = new FormData();
  fd.append('session', session.id);
  if (blob) fd.append('file', blob, blob.type.includes('mp4') ? 'clip.m4a' : 'clip.webm');
  else fd.append('text', text);
  try {
    const data = await api('/api/turn', { method: 'POST', body: fd });
    $('heard').textContent = data.transcript || '(kuch sunai nahi diya)';
    const ms = data.ms || {};
    $('timing').textContent = `stt ${ms.stt ?? '-'} · judge ${ms.judge ?? '-'} · server ${ms.total ?? '-'} ms`;
    if (data.done) examinerSays(data.say, data.audio, null, () => showResult(data.report, data.say));
    else examinerSays(data.say, data.audio, data.node && { ...data.node, name: data.nodeName });
  } catch (err) {
    releasedAt = 0;
    if (err.status === 409 && /in progress/.test(err.message)) return; // the first request is still running
    status(`Kuch gadbad hui: ${err.message}. Phir se bolo.`);
    busy = false;
    $('talk').disabled = false;
  }
}

function examinerSays(text, audioB64, node, onEnd) {
  $('say').textContent = text;
  if (node) {
    $('nodeName').textContent = node.name || node.id.replace(/_/g, ' ');
    $('phase').textContent = node.phase === 'apply' ? 'Use karo' : 'Samjhao';
  }
  const done = () => {
    busy = false;
    $('talk').disabled = false;
    if (onEnd) {
      status('');
      onEnd();
    } else {
      status('Ab tumhari baari. Button dabaa ke rakho aur bolo.');
      armNudge();
    }
  };
  status('Examiner bol raha hai...');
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
  // Prefer a Hindi voice, then Indian English; within each, prefer the natural/neural voices
  // (Edge "Online (Natural)", Chrome "Google …") over old robotic local ones (e.g. Windows Kalpana).
  const score = (v) => {
    const lang = (v.lang || '').replace('_', '-');
    const base = lang === 'hi-IN' ? 30 : lang.startsWith('hi') ? 20 : lang === 'en-IN' ? 10 : 0;
    return base && base + (/natural|neural|online|google/i.test(v.name) ? 5 : 0);
  };
  return voices.filter(score).sort((a, b) => score(b) - score(a))[0] || null;
}

function speakOnDevice(text, done) {
  if (!('speechSynthesis' in window)) return done();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) u.voice = voice;
  u.lang = voice?.lang || 'hi-IN';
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
  nudgeTimer = setTimeout(() => status('Koi baat nahi, socho aur bolo. "Pata nahi" bolna bhi theek hai.'), NUDGE_MS);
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

function showResult(rep, debrief) {
  clearTimeout(nudgeTimer);
  releaseMic();
  wakeLock?.release().catch(() => {});
  show('result');
  $('concept').textContent = rep.concept;
  $('words').textContent = rep.words;
  $('stuck').textContent = rep.stuck ? `Yahan atke: ${rep.stuck.name}` : 'Koi bada gap nahi mila.';
  $('debrief').textContent = debrief;
  const label = { solid: 'Pakka', assumed: 'Pakka (upar se)', shaky: 'Kachcha', missing: 'Gap', not_reached: 'Nahi poochha' };
  // The server sends the chain in concept-graph order (parent before its prerequisites), so keep
  // that order and indent by depth; sorting by depth would split prerequisites from their parent.
  $('chain').replaceChildren(
    ...rep.chain
      .filter((c) => c.depth !== null)
      .map((c) => {
        const li = document.createElement('li');
        li.className = c.status + (rep.stuck?.id === c.id ? ' stuckpoint' : '');
        li.style.marginLeft = `${c.depth * 16}px`;
        li.textContent = c.name;
        const s = document.createElement('small');
        s.textContent = label[c.status] ?? c.status;
        li.append(s);
        return li;
      }),
  );
}
