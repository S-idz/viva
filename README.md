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

For the full voice loop, copy `.env.example` to `.env` and set `GROQ_API_KEY` (free, no card), then run `docker compose up` again. Groq Whisper hears the answer, Groq gpt-oss-120b judges it, and the phone's own voice reads the examiner's lines.
Optional paid upgrades, each overriding the free path when set: `SARVAM_API_KEY` (Indian-language speech in and out) and `ANTHROPIC_API_KEY` (Claude judge).
On a phone, the mic needs HTTPS: `cloudflared tunnel --url http://localhost:3000` and open the printed link.

## How a turn works

```
hold-to-talk (browser MediaRecorder, webm/opus or mp4, <= 28 s)
  -> POST /api/turn (multipart)
  -> speech-to-text: Sarvam saaras:v4 (codemix) if set, else Groq whisper-large-v3
  -> judge: Claude Haiku 5.5 if set, else Groq gpt-oss-120b, else keyword fallback.
     Verdict: solid / shaky / missing / don't know / off-topic / unclear, plus an own-words score (1-5)
  -> viva engine (server/viva.js) picks the next question: apply probe, descend to a prerequisite,
     next sibling, read-back on a mishear, or finish
  -> voice: Sarvam bulbul:v4-flash (mp3) if set, else the phone's built-in speech synthesis
```

The model only judges. The route through the concept graph is deterministic code, so the same answers always give the same path, and it is tested without keys.

## Privacy

Audio is sent to the speech-to-text provider (Groq, or Sarvam if set) for transcription and never stored by Viva. Only the transcript and the judgement are kept, in SQLite on the container's volume, and they are deleted after 30 days (`RETENTION_DAYS`). Check each provider's data-retention settings before using with students. If you use Sarvam, turn off training on inputs (Settings → Organisation → General) and set retention to 0 days; Sarvam trains on inputs by default.

## Tests

```bash
npm install
npm test                          # 82 tests, no keys or network: engine paths (Priya, Rahul, mishear...), routes, providers, judge
npm run smoke                     # full HTTP loop against a running server, typed answers
npm run eval:judge                # judge vs 40 hand-labelled answers (needs GROQ_API_KEY in .env); 90% agreement on 29 Nov
```

## Layout

| Path | What |
|---|---|
| `server/index.js` | Fastify routes: `/api/health`, `/api/session`, `/api/turn`, `/api/session/:id` |
| `server/viva.js` | Viva engine: explain → apply, prerequisite descent, stuck point, scores |
| `server/examiner.js` | Judge (Claude or Groq) + keyword fallback + spoken debrief |
| `server/speech.js` | Speech-to-text (Sarvam or Groq Whisper) and Sarvam TTS |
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
- The keyword fallback in demo mode is crude by design; real judging needs a Groq or Anthropic key.
- Not yet tested on Bengali or Marathi speakers.

## Contributing

Project wiki (architecture, engine, judge, metrics, hackathon checklist, decisions): [docs/wiki](docs/wiki/Home.md).

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues and student-data concerns: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
