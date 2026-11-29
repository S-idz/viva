// Viva client: hold-to-talk recorder, one <audio> element for playback, three screens.
const $ = (id) => document.getElementById(id);
const MAX_CLIP_MS = 28_000; // Sarvam REST rejects clips over 30 s
const NUDGE_MS = 10_000;

const player = $('player');
let health = { keys: {} };
let session = null;
let recorder = null;
let chunks = [];
let clipTimer = null;
let nudgeTimer = null;
let releasedAt = 0;
let busy = false;

init();

async function init() {
  try {
    health = await (await fetch('/api/health')).json();
  } catch {
    banner('Server se connect nahi ho paaya.');
    return;
  }
  for (const c of health.chapters) $('chapter').append(new Option(c.title, c.id));
  const k = health.keys;
  if (!k.stt || !k.judge) {
    banner(`Key not set: ${k.stt ? '' : 'speech-to-text (GROQ_API_KEY). Type your answers. '}${k.judge ? '' : 'Judge (GROQ_API_KEY). Demo mode: answers scored by keywords.'}`);
  }
  $('begin').onclick = begin;
  $('again').onclick = () => location.reload();
  setupTalk();
  $('typed').onsubmit = (e) => {
    e.preventDefault();
    const text = $('typedText').value.trim();
    if (!text || busy) return;
    $('typedText').value = '';
    sendTurn({ text });
  };
}

function banner(msg) {
  $('banner').textContent = msg;
  $('banner').hidden = false;
}

function show(id) {
  for (const s of ['start', 'room', 'result']) $(s).hidden = s !== id;
}

// A silent WAV played inside the first tap unlocks audio for the session on Chrome and iOS.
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
  if (health.keys.stt) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      setupRecorder(stream);
    } catch {
      banner('Mic ki permission nahi mili. Browser settings mein mic allow karo, ya HTTPS link use karo.');
      $('typed').hidden = false;
    }
  } else {
    $('typed').hidden = false;
    $('talk').hidden = true;
  }
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chapter: $('chapter').value }),
  });
  session = await res.json();
  show('room');
  examinerSays(session.say, session.audio, session.node);
}

function setupRecorder(stream) {
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    chunks = [];
    if (blob.size < 1500) {
      status('Bahut chhota tha. Button dabaa ke rakho jab tak bol rahe ho.');
      return;
    }
    sendTurn({ blob });
  };
}

function setupTalk() {
  const btn = $('talk');
  const start = (e) => {
    e.preventDefault();
    if (!recorder || busy || recorder.state === 'recording') return;
    player.pause();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    clearTimeout(nudgeTimer);
    chunks = [];
    recorder.start(250);
    btn.classList.add('rec');
    $('talkLabel').textContent = 'Bol rahe ho... chhodo jab ho jaaye';
    clipTimer = setTimeout(stop, MAX_CLIP_MS);
  };
  const stop = () => {
    clearTimeout(clipTimer);
    if (!recorder || recorder.state !== 'recording') return;
    releasedAt = performance.now();
    recorder.stop();
    btn.classList.remove('rec');
    $('talkLabel').textContent = 'Dabaa ke bolo';
  };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

async function sendTurn({ blob, text }) {
  busy = true;
  $('talk').disabled = true;
  status('Sun raha hoon...');
  if (!blob) releasedAt = performance.now();
  const fd = new FormData();
  fd.append('session', session.id);
  if (blob) fd.append('file', blob, blob.type.includes('mp4') ? 'clip.m4a' : 'clip.webm');
  else fd.append('text', text);
  try {
    const res = await fetch('/api/turn', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    $('heard').textContent = data.transcript || '(kuch sunai nahi diya)';
    if (data.done) {
      examinerSays(data.say, data.audio, null, () => showResult(data.report, data.say));
    } else {
      examinerSays(data.say, data.audio, data.node);
    }
    const ms = data.ms || {};
    $('timing').textContent = `stt ${ms.stt ?? '-'} · judge ${ms.judge ?? '-'} · tts ${ms.tts ?? '-'} · server ${ms.total ?? '-'} ms`;
  } catch (err) {
    status(`Kuch gadbad hui: ${err.message}. Phir se try karo.`);
    busy = false;
    $('talk').disabled = false;
  }
}

function examinerSays(text, audioB64, node, onEnd) {
  $('say').textContent = text;
  if (node) {
    const name = node.id.replace(/_/g, ' ');
    $('nodeName').textContent = name;
    $('phase').textContent = node.phase === 'apply' ? 'Use karo' : 'Samjhao';
  }
  const done = () => {
    busy = false;
    $('talk').disabled = false;
    status(onEnd ? '' : 'Ab tumhari baari. Button dabaa ke rakho aur bolo.');
    if (onEnd) onEnd();
    else armNudge();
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

// Mic release -> first examiner sound: shown on screen and sent to /api/stats.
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

// Free voice: the phone's own text-to-speech, Hindi voice if the device has one.
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === 'hi-IN') || voices.find((v) => v.lang.startsWith('hi')) || voices.find((v) => v.lang === 'en-IN') || null;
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
  // Some Android builds never fire onend; release the button after a length-based guess.
  const guard = setTimeout(end, 2000 + text.length * 90);
  u.onstart = reportLatency;
  speechSynthesis.speak(u);
}

// After a long silence, nudge once on screen (no extra API cost).
function armNudge() {
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => status('Koi baat nahi, socho aur bolo. "Pata nahi" bolna bhi theek hai.'), NUDGE_MS);
}

function status(msg) {
  $('status').textContent = msg;
}

function showResult(rep, debrief) {
  clearTimeout(nudgeTimer);
  show('result');
  $('concept').textContent = rep.concept;
  $('words').textContent = rep.words;
  $('stuck').textContent = rep.stuck ? `Yahan atke: ${rep.stuck.name}` : 'Koi bada gap nahi mila.';
  $('debrief').textContent = debrief;
  const label = { solid: 'Pakka', assumed: 'Pakka (upar se)', shaky: 'Kachcha', missing: 'Gap', not_reached: 'Nahi poochha' };
  $('chain').replaceChildren(
    ...rep.chain
      .filter((c) => c.depth !== null)
      .sort((a, b) => a.depth - b.depth)
      .map((c) => {
        const li = document.createElement('li');
        li.className = c.status + (rep.stuck?.id === c.id ? ' stuckpoint' : '');
        li.style.marginLeft = `${c.depth * 16}px`;
        li.textContent = c.name;
        const s = document.createElement('small');
        s.textContent = label[c.status] + (c.evidence[0] ? ` · ${c.evidence[0]}` : '');
        li.append(s);
        return li;
      }),
  );
}
