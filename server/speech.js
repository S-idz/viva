// Sarvam REST: saaras:v4 speech-to-text and bulbul:v4-flash text-to-speech.
// The key stays on the server. Audio is never written to disk or the database.

const BASE = 'https://api.sarvam.ai';
const key = () => process.env.SARVAM_API_KEY;
export const hasSarvam = () => Boolean(key());

export class SpeechError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function transcribe(buffer, mimetype, filename = 'clip.webm') {
  if (!hasSarvam()) throw new SpeechError('SARVAM_API_KEY not set', 503);
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mimetype || 'audio/webm' }), filename);
  fd.append('model', 'saaras:v4');
  fd.append('mode', process.env.STT_MODE || 'codemix');
  fd.append('language_code', process.env.STT_LANGUAGE || 'unknown');

  const res = await fetch(`${BASE}/speech-to-text`, {
    method: 'POST',
    headers: { 'api-subscription-key': key() },
    body: fd,
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SpeechError(`STT ${res.status}: ${JSON.stringify(body).slice(0, 300)}`, 502);
  return {
    transcript: (body.transcript || '').trim(),
    language: body.language_code ?? null,
    confidence: body.language_probability ?? null,
  };
}

let speakerRejected = false;

export async function speak(text) {
  if (!hasSarvam()) return null; // UI shows captions only
  const payload = {
    text: text.slice(0, 2500),
    language_code: 'hi-IN',
    model: 'bulbul:v4-flash',
    output_audio_codec: 'mp3',
  };
  const speaker = process.env.TTS_SPEAKER;
  if (speaker && !speakerRejected) payload.speaker = speaker;

  let res = await post(payload);
  if (res.status === 400 && payload.speaker) {
    // Speaker names are model-specific; fall back to the model default once and remember.
    speakerRejected = true;
    delete payload.speaker;
    res = await post(payload);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SpeechError(`TTS ${res.status}: ${JSON.stringify(body).slice(0, 300)}`, 502);
  return body.audios?.[0] ?? null; // base64 mp3
}

function post(payload) {
  return fetch(`${BASE}/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': key(), 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
}
