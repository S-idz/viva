# Architecture

> This page describes the first release (30 Nov): the basic viva in one container. Since 0.2.0, accounts, lessons and the teacher view add a Python AI service and Supabase Postgres; see the README "Architecture" section.

One container: Node 22.13+ (the image uses Node 24), Fastify 5 and the built-in `node:sqlite`. No build step: the phone client is plain HTML, CSS and JS served from `public/`.

## Components

| Path | Role |
|---|---|
| `server/index.js` | Fastify routes, the turn pipeline, per-stage timings |
| `server/viva.js` | Deterministic viva engine: what to ask next, stuck point, scores |
| `server/examiner.js` | Judge (Claude / Groq / keyword fallback), spoken debrief |
| `server/speech.js` | Speech-to-text (Sarvam or Groq Whisper), Sarvam TTS |
| `server/db.js` | SQLite: sessions and turns |
| `server/stats.js` | Latency metrics table, p50/p90 |
| `content/*.json` | Concept graphs, one per chapter |
| `public/` | Phone client: recorder, playback, captions, report |

## Routes

| Route | Does |
|---|---|
| `GET /api/health` | Which keys and providers are active |
| `POST /api/session` | Start a viva, returns the opening line |
| `POST /api/turn` | One answer in (multipart audio or JSON `text`), next examiner line out |
| `GET /api/session/:id` | Transcript and report |
| `POST /api/metric` | The phone reports the time from mic release to first voice |
| `GET /api/stats` | p50/p90 per metric |

## A turn

```
phone: mic opens after each question; a pause sends (MediaRecorder webm/opus or mp4, <= 28 s)
  -> POST /api/turn (multipart)
  -> STT: Sarvam saaras:v4 (codemix) if SARVAM_API_KEY, else Groq whisper-large-v3; noise and silence dropped
  -> judge: Claude Haiku 5.5 if ANTHROPIC_API_KEY, else Groq gpt-oss-120b, else keyword fallback
  -> engine (viva.js): apply probe / go back to a prerequisite / next sibling / read-back / finish
  -> voice: ElevenLabs mp3 if ELEVENLABS_API_KEY, else Sarvam bulbul:v4-flash mp3 if SARVAM_API_KEY, else the phone's speechSynthesis
  -> response: transcript, judgement, next line, audio (optional), timings
```

**Rule: the model only judges.** It labels the answer. Code decides the route through the concept graph, so the same answers always give the same path, and the path is tested without keys. See [Viva engine](Viva-engine.md).

## Provider matrix

| Keys set | Hears | Judges | Speaks | Cost |
|---|---|---|---|---|
| none | typed only | keyword fallback | phone voice | ₹0 (demo mode) |
| `GROQ_API_KEY` | Groq Whisper | Groq gpt-oss-120b | phone voice | ₹0 on the free tier (rate-limited) |
| + `SARVAM_API_KEY` | Sarvam saaras:v4 | Groq | Sarvam bulbul | ≈ ₹12 per 10-minute session (speech is 95% of it) |
| + `ANTHROPIC_API_KEY` | (as above) | Claude Haiku 5.5 | (as above) | + ≈ ₹0.5 per session |

## Data

SQLite on the container volume (`/data/viva.db`):

- `sessions`: id, chapter, engine state (JSON), created_at, ended_at.
- `turns`: session_id, role (examiner/student), text, node_id, meta (STT language and confidence).
- `metrics`: latency samples.

Audio is never stored. See [Privacy and safety](Privacy-and-safety.md).

## Hardening

- Per-IP rate limits: 60 sessions per 10 minutes and 120 turns per minute (sized for a classroom behind one NAT). Over the limit you get a 429 with `retry-after`. Set `TRUST_PROXY=1` behind a tunnel.
- Uploads: audio types only (415 otherwise), 2 MiB cap (413), and an empty file is a 400. One turn in flight per session (409).
- Headers: CSP that allows only this site (media may use `data:` and `blob:`), `nosniff`, `no-referrer`, `Permissions-Policy: microphone=(self)`, COOP. The API also sends `cache-control: no-store`.
- Container: read-only root filesystem, `cap_drop: ALL`, `no-new-privileges`, an init process, graceful SIGTERM (closes the DB), log rotation.
- 5xx errors return a generic message; details go only to the log.
