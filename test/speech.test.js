// speech.js through its exported functions, with global fetch mocked. No network, no real keys.
// Each test imports a fresh copy of the module (?n query), so module state such as the rejected
// TTS speaker cannot leak between tests.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const KEYS = ['GROQ_API_KEY', 'SARVAM_API_KEY', 'ANTHROPIC_API_KEY', 'TTS_SPEAKER', 'STT_MODE', 'STT_LANGUAGE', 'GROQ_STT_MODEL', 'GROQ_STT_LANGUAGE'];
const realFetch = globalThis.fetch;
let n = 0;
let calls;
let replies;
const fresh = () => import(`../server/speech.js?n=${++n}`);

// replies: array of { status, json } | { status, text } | Error, used in order.
function mockFetch(...r) {
  replies = r;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init, headers: Object.fromEntries(new Headers(init.headers || {})), json: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    const next = replies.shift();
    if (!next) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    const body = 'json' in next ? JSON.stringify(next.json) : next.text;
    return new Response(body, { status: next.status ?? 200 });
  };
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  calls = [];
  globalThis.fetch = async () => {
    throw new Error('fetch not mocked');
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of KEYS) delete process.env[k];
});

test('provider selection: none, Groq, Sarvam wins over Groq', async () => {
  const s = await fresh();
  assert.equal(s.sttProvider(), null);
  assert.equal(s.hasSarvam(), false);
  process.env.GROQ_API_KEY = 'g';
  assert.equal(s.sttProvider(), 'groq');
  process.env.SARVAM_API_KEY = 's';
  assert.equal(s.sttProvider(), 'sarvam');
  process.env.SARVAM_API_KEY = '';
  assert.equal(s.sttProvider(), 'groq', 'an empty key counts as unset');
});

test('transcribe with no key: SpeechError 503, no request', async () => {
  const s = await fresh();
  await assert.rejects(s.transcribe(Buffer.from('x'), 'audio/webm'), (e) => e instanceof s.SpeechError && e.status === 503);
  assert.equal(calls.length, 0);
});

test('transcribe via Groq Whisper: endpoint, auth, form fields, trimmed text', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'gsk_secret';
  mockFetch({ status: 200, json: { text: '  chlorophyll light absorb karta hai  ' } });
  const out = await s.transcribe(Buffer.from('abc'), 'audio/mp4', 'clip.m4a');
  assert.deepEqual(out, { transcript: 'chlorophyll light absorb karta hai', dropped: null, language: null, confidence: null, provider: 'groq' });
  const [c] = calls;
  assert.match(c.url, /api\.groq\.com\/openai\/v1\/audio\/transcriptions$/);
  assert.equal(c.headers.authorization, 'Bearer gsk_secret');
  const fd = c.init.body;
  assert.equal(fd.get('model'), 'whisper-large-v3');
  assert.equal(fd.get('response_format'), 'verbose_json');
  assert.equal(fd.get('file').type, 'audio/mp4');
  assert.equal(fd.get('file').name, 'clip.m4a');
  assert.equal(fd.get('language'), null, 'no language forced unless GROQ_STT_LANGUAGE is set');
  assert.ok(c.init.signal, 'request has a timeout signal');
});

test('transcribe via Sarvam: endpoint, key header, codemix, language fields', async () => {
  const s = await fresh();
  process.env.SARVAM_API_KEY = 'sv_secret';
  process.env.GROQ_API_KEY = 'gsk_unused';
  mockFetch({ status: 200, json: { transcript: 'paani xylem se upar jaata hai', language_code: 'hi-IN', language_probability: 0.82 } });
  const out = await s.transcribe(Buffer.from('abc'), undefined);
  assert.deepEqual(out, { transcript: 'paani xylem se upar jaata hai', dropped: null, language: 'hi-IN', confidence: 0.82, provider: 'sarvam' });
  const [c] = calls;
  assert.equal(c.url, 'https://api.sarvam.ai/speech-to-text');
  assert.equal(c.headers['api-subscription-key'], 'sv_secret');
  assert.equal(c.headers.authorization, undefined, 'the Groq key is not sent to Sarvam');
  const fd = c.init.body;
  assert.equal(fd.get('model'), 'saaras:v4');
  assert.equal(fd.get('mode'), 'codemix');
  assert.equal(fd.get('file').type, 'audio/webm', 'missing mimetype defaults to webm');
});

test('transcribe: non-200 is a SpeechError 502 with the status, never the key', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'gsk_secret';
  mockFetch({ status: 401, json: { error: { message: 'Invalid API Key' } } });
  await assert.rejects(s.transcribe(Buffer.from('x'), 'audio/webm'), (e) => {
    assert.ok(e instanceof s.SpeechError);
    assert.equal(e.status, 502);
    assert.match(e.message, /groq 401/);
    assert.ok(!e.message.includes('gsk_secret'));
    return true;
  });
});

test('transcribe: non-JSON error page still gives a SpeechError', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'g';
  mockFetch({ status: 502, text: '<html>Bad gateway</html>' });
  await assert.rejects(s.transcribe(Buffer.from('x'), 'audio/webm'), (e) => e instanceof s.SpeechError && e.status === 502);
});

test('transcribe: 200 with malformed JSON does not throw a SyntaxError', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'g';
  mockFetch({ status: 200, text: 'not json' });
  // Current behaviour: an empty transcript (the judge then asks for a read-back).
  const out = await s.transcribe(Buffer.from('x'), 'audio/webm').catch((e) => e);
  assert.ok(!(out instanceof SyntaxError));
  if (!(out instanceof Error)) assert.equal(out.transcript, '');
});

test('transcribe: 200 with a non-string transcript does not crash', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'g';
  mockFetch({ status: 200, json: { text: 42 } });
  const out = await s.transcribe(Buffer.from('x'), 'audio/webm');
  assert.equal(typeof out.transcript, 'string');
});

test('transcribe: a network error propagates (the route turns it into a 502)', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'g';
  mockFetch(new TypeError('fetch failed'));
  await assert.rejects(s.transcribe(Buffer.from('x'), 'audio/webm'), /fetch failed/);
});

test('speak with no Sarvam key returns null and makes no request', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'g';
  assert.equal(await s.speak('Namaste'), null);
  assert.equal(calls.length, 0);
});

test('speak via Sarvam: payload, 2500-char cap, first audio returned', async () => {
  const s = await fresh();
  process.env.SARVAM_API_KEY = 'sv';
  mockFetch({ status: 200, json: { audios: ['QUJD', 'REVG'] } });
  assert.equal(await s.speak('x'.repeat(3000)), 'QUJD');
  const { json, headers, url } = calls[0];
  assert.equal(url, 'https://api.sarvam.ai/text-to-speech');
  assert.equal(headers['api-subscription-key'], 'sv');
  assert.equal(json.text.length, 2500);
  assert.equal(json.language_code, 'hi-IN');
  assert.equal(json.speaker, undefined);
});

test('speak: 200 with no audios is null; non-200 is a SpeechError 502', async () => {
  const s = await fresh();
  process.env.SARVAM_API_KEY = 'sv';
  mockFetch({ status: 200, json: {} }, { status: 500, json: { error: 'down' } }, { status: 200, text: 'garbage' });
  assert.equal(await s.speak('a'), null);
  await assert.rejects(s.speak('a'), (e) => e instanceof s.SpeechError && e.status === 502 && !e.message.includes('sv'));
  assert.equal(await s.speak('a'), null);
});

test('speak: a speaker the model rejects is retried once without it, then dropped', async () => {
  const s = await fresh();
  process.env.SARVAM_API_KEY = 'sv';
  process.env.TTS_SPEAKER = 'nobody';
  mockFetch({ status: 400, json: { error: 'invalid speaker' } }, { status: 200, json: { audios: ['QQ=='] } }, { status: 200, json: { audios: ['Qg=='] } });
  assert.equal(await s.speak('a'), 'QQ==');
  assert.equal(calls[0].json.speaker, 'nobody');
  assert.equal(calls[1].json.speaker, undefined);
  assert.equal(await s.speak('b'), 'Qg==');
  assert.equal(calls[2].json.speaker, undefined, 'not sent again after the rejection');
});

test('speak: a 400 unrelated to the speaker does not drop the speaker for good', async () => {
  const s = await fresh();
  process.env.SARVAM_API_KEY = 'sv';
  process.env.TTS_SPEAKER = 'anushka';
  mockFetch({ status: 400, json: { error: { message: 'text must not be empty' } } }, { status: 400, json: { error: { message: 'text must not be empty' } } }, { status: 200, json: { audios: ['QQ=='] } });
  await s.speak('').catch(() => {});
  await s.speak('Namaste');
  assert.equal(calls.at(-1).json.speaker, 'anushka');
});

test('cleanTranscript: noise Whisper was unsure about is dropped, real speech is kept', async () => {
  const { cleanTranscript } = await fresh();
  const speech = { text: ' Plants make glucose.', no_speech_prob: 0.02, avg_logprob: -0.3 };
  const hum = { text: ' Photosynthesis, chlorophyll, carbon dioxide.', no_speech_prob: 0.92, avg_logprob: -1.4 };
  assert.deepEqual(cleanTranscript('Plants make glucose.', [speech]), { text: 'Plants make glucose.', dropped: null });
  assert.deepEqual(cleanTranscript('Photosynthesis, chlorophyll, carbon dioxide.', [hum]), { text: '', dropped: 'no_speech' });
  assert.deepEqual(cleanTranscript('Plants make glucose. Photosynthesis, chlorophyll, carbon dioxide.', [speech, hum]), { text: 'Plants make glucose.', dropped: 'no_speech' });
  // High no-speech odds alone are not enough: a quiet but confident answer stays.
  assert.equal(cleanTranscript('pata nahi', [{ text: 'pata nahi', no_speech_prob: 0.7, avg_logprob: -0.4 }]).text, 'pata nahi');
});

test('cleanTranscript: phrases Whisper invents from silence are dropped; answers that contain them are not', async () => {
  const { cleanTranscript } = await fresh();
  for (const t of ['Thank you.', 'Thanks for watching!', 'you', 'धन्यवाद।']) assert.equal(cleanTranscript(t).text, '', t);
  assert.equal(cleanTranscript('Thank you, the current depends on resistance.').text, 'Thank you, the current depends on resistance.');
});

test('cleanTranscript: bare punctuation from a hum is no answer; short answers in any script stay', async () => {
  const { cleanTranscript } = await fresh();
  for (const t of ['.', ' . ', '...', '?', '।']) assert.deepEqual(cleanTranscript(t), { text: '', dropped: 'no_words' }, JSON.stringify(t));
  for (const t of ['Xylem.', 'पता नहीं।', 'நான்', '7', 'CO2?']) assert.equal(cleanTranscript(t).text, t.trim(), t);
});

test('transcribe (groq): asks for verbose_json and returns the cleaned transcript', async () => {
  const s = await fresh();
  process.env.GROQ_API_KEY = 'gq';
  mockFetch({ status: 200, json: { text: ' Thank you.', language: 'english', segments: [{ text: ' Thank you.', no_speech_prob: 0.95, avg_logprob: -1.2 }] } });
  const out = await s.transcribe(Buffer.from('x'), 'audio/webm');
  assert.equal(out.transcript, '');
  assert.equal(out.dropped, 'no_speech');
});
