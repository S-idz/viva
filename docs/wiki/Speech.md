# Speech

`server/speech.js` (server) and `public/app.js` (phone).

## Hearing (speech-to-text)

| Provider | When | Notes |
|---|---|---|
| Sarvam `saaras:v4` | `SARVAM_API_KEY` set | `mode=codemix`, `language_code=unknown` (auto). Built for Indian code-mix. 30 s per request; 60 req/min on pay-as-you-go |
| Groq `whisper-large-v3` | `GROQ_API_KEY` set (default free path) | Optional `GROQ_STT_LANGUAGE=hi` pins Hindi. ≈ 1.4–1.6 s for a 9 s clip |

The browser sends the recorded blob as-is (webm/opus on Android Chrome, mp4 on iOS Safari). There is no server-side transcoding.

## Recorder (phone)

- Hold to talk. `MAX_CLIP_MS = 28 s`, because Sarvam rejects clips over 30 s.
- The mic needs HTTPS on a phone; use a `cloudflared` tunnel (see [Runbook](Runbook.md)).
- An empty utterance is spoken on the first tap to unlock speech on iOS.

## Speaking (voice)

| Provider | When | Notes |
|---|---|---|
| Sarvam `bulbul:v4-flash` | `SARVAM_API_KEY` set | mp3 returned in the turn response. `TTS_SPEAKER` picks the persona |
| Phone `speechSynthesis` | default | Prefers a `hi-IN` voice, then `hi*`, then `en-IN`. Costs nothing and adds no network round trip |

## Limits to remember

- No language is certified yet: there is no word-error data from real students. English and Hindi (including Hindi code-mix) are checked by the team. Don't show Bengali or Marathi on video.
- Sarvam trains on inputs by default. Turn that off before any student uses it (see [Privacy and safety](Privacy-and-safety.md)).
