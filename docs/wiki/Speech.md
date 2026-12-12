# Speech

`server/speech.js` (server) and `public/app.js` (phone).

## Hearing (speech-to-text)

| Provider | When | Notes |
|---|---|---|
| Sarvam `saaras:v4` | `SARVAM_API_KEY` set | `mode=codemix`, `language_code=unknown` (auto). Built for Indian code-mix. 30 s per request; 60 req/min on pay-as-you-go |
| Groq `whisper-large-v3` | `GROQ_API_KEY` set (default free path) | Optional `GROQ_STT_LANGUAGE=hi` pins Hindi. ≈ 1.4–1.6 s for a 9 s clip (29 Nov); ≈ 0.55 s per turn on a laptop (12 Dec 2026). Free tier: 20 speech requests a minute |

The browser sends the recorded blob as-is (webm/opus on Android Chrome, mp4 on iOS Safari). There is no server-side transcoding.

### Noise filter

- The phone sends a clip only if it heard at least 0.4 s of voice.
- Groq Whisper is called with `response_format=verbose_json`. The server drops segments Whisper marks as likely silence (`no_speech_prob` > 0.6 with `avg_logprob` < -1), clips that are only a phrase Whisper invents from silence ("Thank you.", "Thanks for watching", "धन्यवाद"), and transcripts with no letter or digit (a hum heard as ".").
- Drops are logged as `stt_dropped`. An empty transcript goes down the "didn't catch that, say it again" path.

## Recorder (phone)

- No button to hold and no setting. The mic opens by itself after each question is spoken.
- A pause sends the answer: about 1.8 s of quiet after at least 0.4 s of speech. A tap sends early, or reopens the mic after it closed.
- After 20 s with no speech the mic closes and nothing is sent.
- `MAX_CLIP_MS = 28 s`, because speech-to-text rejects clips over 30 s.
- The mic needs HTTPS on a phone; use a `cloudflared` tunnel (see [Runbook](Runbook.md)).
- An empty utterance is spoken on the first tap to unlock speech on iOS.

## Speaking (voice)

| Provider | When | Notes |
|---|---|---|
| ElevenLabs | `ELEVENLABS_API_KEY` set, for English and Hindi | mp3 returned in the turn response. Free plan: about 10,000 characters a month; when it runs out, the device voice is used |
| Sarvam `bulbul:v4-flash` | `SARVAM_API_KEY` set | mp3 returned in the turn response. `TTS_SPEAKER` picks the persona |
| Phone `speechSynthesis` | default | A voice in the chosen language, Indian locale first (`hi-IN`; English prefers `en-IN`). Costs nothing and adds no network round trip |

## Limits to remember

- No language is certified yet: there is no word-error data from real students. English and Hindi (including Hindi code-mix) are checked by the team. The examiner speaks only English or Hindi (the "Voice" picker); the screen is always English. Don't show Bengali or Marathi on video.
- Sarvam trains on inputs by default. Turn that off before any student uses it (see [Privacy and safety](Privacy-and-safety.md)).
