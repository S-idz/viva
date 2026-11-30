# Viva

[![CI](https://github.com/S-idz/viva/actions/workflows/ci.yml/badge.svg)](https://github.com/S-idz/viva/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A 10-minute **spoken** science viva for Indian Class 9–10 students. The student picks **English or हिंदी** on the start screen; the screen, the examiner's voice and the debrief follow that choice, and answers can be in English, Hindi or a mix.
The student holds a button and explains a concept aloud. The examiner asks them to explain it, then to use it in a new situation. When an answer breaks, it walks back down the prerequisites until it finds where understanding actually stops. The student gets two scores (concept understanding, and how much was in their own words), the stuck point, and a spoken debrief.

Theme: Inclusive education. Two NCERT Class 10 chapters: Photosynthesis (Life Processes) and Electricity (Ohm's law, resistance, series and parallel, heating effect). A Back button leaves a viva at any time; no sign-in, no personal data.

## Run it

```bash
docker compose up --build
```

Open http://localhost:3000. No `.env` is needed to boot: the screen says **key not set**, answers are typed, and a keyword fallback scores them (demo mode).

For the full voice loop, copy `.env.example` to `.env` and set `GROQ_API_KEY` (free, no card), then run `docker compose up` again. Groq Whisper hears the answer, Groq gpt-oss-120b judges it, and the phone's own voice reads the examiner's lines.
Optional upgrades, each overriding the free path when set: `ELEVENLABS_API_KEY` (natural examiner voice; pick an Indian voice with `ELEVENLABS_VOICE_ID`), `SARVAM_API_KEY` (Indian-language speech in and out) and `ANTHROPIC_API_KEY` (Claude judge). `VIVA_MAX_ANSWERS` sets the viva length (default 18; 6 for a quick viva).
On a phone, the mic needs HTTPS: `cloudflared tunnel --url http://localhost:3000` and open the printed link.
Behind a tunnel or proxy, set `TRUST_PROXY=1` so per-IP rate limits see the real client. For another host port, add a `compose.override.yml` (see the comment in `docker-compose.yml`).

## The examiner is an agent loop

Every turn runs the same four-step loop: **hear → judge → plan → speak**. The LLM handles only the step that needs language understanding (judging an answer). The planning step is deterministic code over a concept graph, so the agent is predictable, testable without keys, and cheap.

```mermaid
flowchart LR
  S([Student speaks]) --> H[Hear<br/>speech-to-text]
  H --> J[Judge<br/>LLM, rubric, JSON verdict]
  J --> P[Plan<br/>viva engine over concept graph]
  P --> K[Speak<br/>TTS or device voice]
  K --> S
  M[(Session memory<br/>SQLite: path, verdicts, last 2 turns)] <--> J
  M <--> P
  P -->|stuck point found or time up| R([Report: 2 scores, stuck point, spoken debrief])
```

| Step | What it does | Guardrail |
|---|---|---|
| Hear | Groq Whisper or Sarvam saaras:v4, Hinglish code-mix | 28 s clip cap; a likely mishear triggers a read-back ("I heard: … Could you say that again?") instead of a wrong judgement |
| Judge | LLM returns `solid / shaky / missing / don't know / off-topic / unclear` + own-words score | Output schema validated; 4 s budget; keyword fallback on timeout or no key; 90% agreement with a 40-answer hand-labelled eval |
| Plan | Picks the next action: apply probe, descend to a prerequisite, next sibling, or finish | Pure function of state, so the same answers always give the same path; 90 tests |
| Speak | Reads the next line aloud | Falls back to the phone's own voice; captions always on screen |

This split is deliberate: an open-ended LLM agent would choose different questions for the same answers, cannot be unit-tested, and costs more tokens per turn. Here, the model's judgement is the only non-deterministic input.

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
npm test                          # 90 tests, no keys or network: engine paths (Priya, Rahul, mishear...), routes, providers, judge
npm run smoke                     # full HTTP loop against a running server, typed answers
node scripts/browser-check.mjs    # headless Chrome on a phone viewport: start screen, a turn, no console/CSP errors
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
| Server time per spoken turn, p50 (Groq Whisper + Groq judge, 29 Nov) | ≈ 2.1 s (speech-to-text ≈ 1.4 s, judge ≈ 0.7 s) |
| Mic release → examiner voice, phone, p50 | _to measure_ (`node scripts/stats.mjs` or `GET /api/stats`, kind `phone_release_to_voice`) |
| Judge agreement with hand labels, 40-answer eval (Groq gpt-oss-120b) | 90% (keyword fallback: 77.5%) |
| Judge prompt size per turn | ≈ 930 tokens (Groq free plan: 8,000 tokens/min) |
| Cost per 10-minute session | ₹0 on the Groq free plan; ≈ ₹12 with Sarvam speech + Claude judge (speech is 95% of it) |

## Limitations (v0)

- Two Class 10 chapters (Photosynthesis, Electricity). No sign-in; a session is an anonymous ID.
- The keyword fallback in demo mode is crude by design; real judging needs a Groq or Anthropic key.
- Not yet tested on Bengali or Marathi speakers.

## Contributing

Project wiki (architecture, engine, judge, metrics, hackathon checklist, decisions): [docs/wiki](docs/wiki/Home.md).

Pitch deck: [docs/Viva-deck.pdf](docs/Viva-deck.pdf).

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues and student-data concerns: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
