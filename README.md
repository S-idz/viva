# Viva

[![CI](https://github.com/S-idz/viva/actions/workflows/ci.yml/badge.svg)](https://github.com/S-idz/viva/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A 10-minute **spoken** science viva for Indian Class 9–10 students, in Hindi, English or Hinglish code-mix.
The student holds a button and explains a concept aloud. The examiner asks them to explain it, then to use it in a new situation. When an answer breaks, it walks back down the prerequisites until it finds where understanding actually stops. The student gets two scores (concept understanding, and how much was in their own words), the stuck point, and a spoken debrief.

Theme: Inclusive education. v0 covers one chapter: Photosynthesis (NCERT Class 10, Life Processes).

## Run it

```bash
docker compose up --build
```

Open http://localhost:3000. No `.env` is needed to boot: the screen says **key not set**, answers are typed, and a keyword fallback scores them (demo mode).

For the full voice loop, copy `.env.example` to `.env` and set `SARVAM_API_KEY` and `ANTHROPIC_API_KEY`, then run `docker compose up` again.
On a phone, the mic needs HTTPS: `cloudflared tunnel --url http://localhost:3000` and open the printed link.

## How a turn works

```
hold-to-talk (browser MediaRecorder, webm/opus or mp4, <= 28 s)
  -> POST /api/turn (multipart)
  -> Sarvam saaras:v4 speech-to-text (codemix, language auto-detect)
  -> Claude Haiku 5.5 judges the answer: solid / shaky / missing / don't know / off-topic / unclear,
     plus an own-words score (1-5). Thinking off, effort low, JSON schema output, cached system prompt.
  -> viva engine (server/viva.js) picks the next question: apply probe, descend to a prerequisite,
     next sibling, read-back on a mishear, or finish
  -> Sarvam bulbul:v4-flash text-to-speech (mp3) -> one <audio> element on the phone
```

The model only judges. The route through the concept graph is deterministic code, so the same answers always give the same path, and it is tested without keys.

## Privacy

Audio is sent to Sarvam for transcription and never stored by Viva. Only the transcript and the judgement are kept, in SQLite on the container's volume. Before using with students, turn off training on inputs in the Sarvam dashboard (Settings → Organisation → General) and set retention to 0 days; Sarvam trains on inputs by default.

## Tests

```bash
npm install
npm test                          # engine: strong student, Priya (stuck at diffusion), Rahul (recites, can't apply), mishear, off-topic
npm run smoke                     # full HTTP loop against a running server, typed answers
```

## Layout

| Path | What |
|---|---|
| `server/index.js` | Fastify routes: `/api/health`, `/api/session`, `/api/turn`, `/api/session/:id` |
| `server/viva.js` | Viva engine: explain → apply, prerequisite descent, stuck point, scores |
| `server/examiner.js` | Claude judge + keyword fallback + spoken debrief |
| `server/speech.js` | Sarvam STT and TTS |
| `server/db.js` | SQLite via built-in `node:sqlite` |
| `content/photosynthesis.json` | Concept graph: 7 concepts, explain and apply question for each |
| `public/` | Phone client, no build step |

## Measured

| Metric | Value |
|---|---|
| Mic release → examiner audio, phone, p50 | _to measure_ |
| Cost per 10-minute session (estimate) | ≈ ₹12 (speech is 95%) |

## Limitations (v0)

- One chapter. No sign-in; a session is an anonymous ID.
- The keyword fallback in demo mode is crude by design; real judging needs the Anthropic key.
- Not yet tested on Bengali or Marathi speakers.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues and student-data concerns: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
