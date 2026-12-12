// Speech in and out. The keys stay on the server; audio is never written to disk or the database.
//
// Speech-to-text: Groq Whisper (free plan) or Sarvam saaras:v4 (paid, best Hinglish). Sarvam wins if both are set.
// Text-to-speech: ElevenLabs (natural voice, free plan) or Sarvam bulbul:v4-flash; otherwise the phone's own voice.

const SARVAM = 'https://api.sarvam.ai';
const GROQ_STT = 'https://api.groq.com/openai/v1/audio/transcriptions';

import { langInfo } from './i18n.js';

// ElevenLabs' flash v2.5 model covers only these of our languages; others go to Sarvam (all 11) or the phone.
const ELEVEN_LANGS = new Set(['en', 'hi', 'ta']);

export const hasSarvam = () => Boolean(process.env.SARVAM_API_KEY);
export const hasEleven = () => Boolean(process.env.ELEVENLABS_API_KEY);
export const ttsProvider = () => (hasEleven() ? 'elevenlabs' : hasSarvam() ? 'sarvam' : 'device');
export const hasGroq = () => Boolean(process.env.GROQ_API_KEY);
export const sttProvider = () => (hasSarvam() ? 'sarvam' : hasGroq() ? 'groq' : null);

export class SpeechError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function transcribe(buffer, mimetype, filename = 'clip.webm') {
  const provider = sttProvider();
  if (!provider) throw new SpeechError('No speech-to-text key set', 503);
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mimetype || 'audio/webm' }), filename);

  let url, headers;
  if (provider === 'sarvam') {
    url = `${SARVAM}/speech-to-text`;
    headers = { 'api-subscription-key': process.env.SARVAM_API_KEY };
    fd.append('model', process.env.SARVAM_STT_MODEL || 'saaras:v4');
    fd.append('mode', process.env.STT_MODE || 'codemix');
    fd.append('language_code', process.env.STT_LANGUAGE || 'unknown');
  } else {
    url = GROQ_STT;
    headers = { authorization: `Bearer ${process.env.GROQ_API_KEY}` };
    fd.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3');
    fd.append('response_format', 'verbose_json'); // per-segment no-speech odds, to drop noise
    fd.append('temperature', '0');
    // A short science prompt nudges Whisper to keep English terms in Latin script inside Hindi speech.
    fd.append('prompt', 'Hinglish Class 10 science viva. Photosynthesis, chlorophyll, carbon dioxide, stomata, diffusion, xylem, glucose. Electricity, current, voltage, potential difference, resistance, Ohm law, series, parallel, ampere, volt, ohm.');
    if (process.env.GROQ_STT_LANGUAGE) fd.append('language', process.env.GROQ_STT_LANGUAGE);
  }

  const res = await fetch(url, { method: 'POST', headers, body: fd, signal: AbortSignal.timeout(20_000) });
  const raw = await res.text();
  if (!res.ok) throw new SpeechError(`STT ${provider} ${res.status}: ${raw.slice(0, 300)}`, 502);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new SpeechError(`STT ${provider} returned non-JSON: ${raw.slice(0, 100)}`, 502);
  }
  const raw_text = body?.transcript ?? body?.text;
  const { text, dropped } = cleanTranscript(typeof raw_text === 'string' ? raw_text : '', body?.segments);
  return {
    transcript: text,
    dropped,
    language: body.language_code ?? body.language ?? null,
    confidence: body.language_probability ?? null,
    provider,
  };
}

// Noise must not become an answer. Whisper writes text even for a hum, a fan or a beep: it reports, per
// segment, the odds that there was no speech at all. A segment is dropped when Whisper itself was unsure
// (the same cut Whisper uses: no-speech odds over 0.6 with a low average log-probability). Whole clips that
// are only a phrase Whisper is known to invent from silence ("Thank you.", "Thanks for watching") are
// dropped too. An empty transcript then goes down the "didn't catch that, say it again" path.
const NO_SPEECH = 0.6;
const LOW_LOGPROB = -1;
const INVENTED = /^(?:thank you(?: so much)?(?: for watching)?|thanks for watching|thank you very much|you|bye|okay|subscribe|please subscribe|subtitles? by .*|धन्यवाद|शुक्रिया)[.!। ]*$/i;
export function cleanTranscript(text, segments) {
  let out = String(text || '').trim();
  let dropped = null;
  if (Array.isArray(segments) && segments.length) {
    const kept = segments.filter((g) => !(Number(g.no_speech_prob) > NO_SPEECH && Number(g.avg_logprob) < LOW_LOGPROB));
    if (kept.length < segments.length) {
      dropped = 'no_speech';
      out = kept.map((g) => String(g.text || '').trim()).filter(Boolean).join(' ');
    }
  }
  if (out && INVENTED.test(out)) {
    dropped = 'invented_phrase';
    out = '';
  }
  // A hum or room noise can come back as bare punctuation ("."): no letter or digit in any script is no answer.
  if (out && !/[\p{L}\p{N}]/u.test(out)) {
    dropped = 'no_words';
    out = '';
  }
  return { text: out, dropped };
}

let speakerRejected = false;

// Returns base64 mp3, or null so the client speaks the line with the phone's voice.
export async function speak(text, lang = 'hi') {
  if (hasEleven() && ELEVEN_LANGS.has(lang)) return elevenTts(text);
  if (!hasSarvam()) return null;
  const payload = { text: text.slice(0, 2500), language_code: langInfo(lang).sarvam, model: process.env.SARVAM_TTS_MODEL || 'bulbul:v4-flash', output_audio_codec: 'mp3' };
  const speaker = process.env.TTS_SPEAKER;
  if (speaker && !speakerRejected) payload.speaker = speaker;

  let res = await sarvamTts(payload);
  if (res.status === 400 && payload.speaker) {
    // Speaker names are model-specific. Retry once with the model default, but only stop sending the
    // speaker for good when the error is actually about the speaker (not, say, empty text).
    const err = await res.text();
    if (/speaker/i.test(err)) speakerRejected = true;
    delete payload.speaker;
    res = await sarvamTts(payload);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SpeechError(`TTS ${res.status}: ${JSON.stringify(body).slice(0, 300)}`, 502);
  return body.audios?.[0] ?? null;
}

function sarvamTts(payload) {
  return fetch(`${SARVAM}/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': process.env.SARVAM_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
}

// ElevenLabs multilingual voice: one voice speaks English, Hindi and Hinglish naturally.
async function elevenTts(text) {
  const voice = process.env.ELEVENLABS_VOICE_ID || 'JBFqnCBsd6RMkjVDRZzb';
  const model = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text: text.slice(0, 2500), model_id: model }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new SpeechError(`TTS elevenlabs ${res.status}: ${(await res.text()).slice(0, 300)}`, 502);
  return Buffer.from(await res.arrayBuffer()).toString('base64');
}
