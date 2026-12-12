# Viva

[![CI](https://github.com/S-idz/viva/actions/workflows/ci.yml/badge.svg)](https://github.com/S-idz/viva/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)
![Python](https://img.shields.io/badge/python-%E2%89%A53.11-3776AB?logo=python&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**A spoken science viva for Indian Class 9–10 students that finds the exact wrong idea behind an answer.**

AI tutors answer students' questions. Viva has the student explain a concept aloud, in English, Hindi or a mix, and examines it. When an answer breaks, Viva walks back through the prerequisites to the point where understanding stops, names the misconception ("you think current gets used up in the bulb"), quotes the student's own words as evidence, and gives the fix. Teachers see which wrong ideas their class holds.

Covers three NCERT Class 10 topics: Photosynthesis, the full Life Processes chapter (20 concepts: nutrition, respiration, transportation, excretion) and Electricity.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Evaluation](#evaluation)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Privacy and safety](#privacy-and-safety)
- [Limitations](#limitations)
- [Documentation](#documentation)

## Features

- **Spoken, bilingual viva.** The student picks English or हिंदी; the screen, the examiner's voice and the debrief follow. Answers can be in English, Hindi or Hinglish.
- **Finds the stuck point.** The examiner asks the student to explain each concept, then to apply it. A weak answer sends it down to the prerequisites until it finds where understanding stops.
- **Names the misconception.** For chapters with a misconception bank, Viva identifies the specific wrong idea, asks one authored question that separates it from the right idea, and confirms or clears it.
- **Report and debrief.** Two scores (understanding, own words), the stuck point, each confirmed wrong idea with the student's words and its fix, read aloud.
- **Grounded lessons.** A signed-in student gets a 2-minute lesson on the stuck concept, written only from our notes and citing them.
- **Teacher view.** A class heatmap of misconceptions, with one-tap agree/disagree on every diagnosis.
- **Accounts without a child's email.** A teacher or parent holds the account; students join with a class code, nickname and PIN.
- **Runs with no keys.** Without an `.env`, answers are typed and a keyword fallback scores them (demo mode).

## How it works

### Architecture

```
Phone browser ── Node/Fastify (screens, voice, viva engine, httpOnly session cookies)
                    │ x-internal-token + the user's Supabase JWT        (only when AI_URL is set)
                 FastAPI AI service ── LangGraph judge, misconception diagnosis,
                    │                    hybrid retrieval, grounded lessons, teacher insights
                 Supabase Postgres: Auth, Row Level Security, pgvector (bge-m3, 1024 dims)
```

The Node app runs on its own: screens, speech, the viva engine and a built-in judge. The Python AI service adds accounts, diagnosis, lessons and the teacher view. With `AI_URL` unset, the app works without it.

### The examiner loop

Every turn runs **hear → judge → plan → speak**. The language model only judges. Choosing the next question is deterministic code over a concept graph, so the same answers always take the same path, and the engine is tested without keys.

```mermaid
flowchart LR
  S([Student speaks]) --> H[Hear<br/>speech-to-text]
  H --> J[Judge<br/>LLM, rubric, JSON verdict]
  J --> P[Plan<br/>viva engine over concept graph]
  P --> K[Speak<br/>TTS or device voice]
  K --> S
  M[(Session memory<br/>path, verdicts, last 2 turns)] <--> J
  M <--> P
  P -->|stuck point found or time up| R([Report: scores, stuck point, wrong ideas, spoken debrief])
```

| Step | What it does | Guardrail |
|---|---|---|
| Hear | Sarvam saaras:v4 (code-mix) if set, else Groq Whisper | 28 s clip cap; a likely mishear triggers a read-back ("I heard: … Could you say that again?") instead of a wrong judgement |
| Judge | Returns `solid / shaky / missing / don't know / off-topic / unclear` plus an own-words score | Output schema validated; time budget; keyword fallback on timeout or no key |
| Plan | Next action: apply probe, descend to a prerequisite, next sibling, misconception probe, or finish | Pure function of state; scripted tests for each path |
| Speak | Reads the next line aloud | Falls back to the phone's own voice; captions always on screen |

An open-ended agent would ask different questions for the same answers, could not be unit-tested, and would cost more per turn. Here the model's judgement is the only non-deterministic input.

### Misconception diagnosis

```
answer ─► retrieve ─► judge ─► validate ─► engine (code) ─► probe ─► confirm / clear ─► report + fix
          BM25 over   names a   id must be   confident +       authored   solid = cleared
          the bank,   bank id,  offered;     evidenced only;   question   shaky/missing =
          <= 8 shown  quote,    quote must   max 3 per viva               confirmed
                      confidence be in the transcript
```

- **Misconception bank** (`content/misconceptions/electricity.json`): 35 named wrong ideas, 5 per concept, drawn from physics-education research (Shipstone; McDermott and Shaffer). Each has student phrasings (English, Hinglish, Hindi), one *discriminating probe* whose answer differs between the wrong idea and the right one, and an authored fix in English and Hindi. All are marked `draft` until a teacher verifies them; `test/misconceptions.test.js` enforces completeness.
- **Retrieve, then judge.** The server sends the concept's candidates plus its prerequisites' (a wrong idea often sits one level down). `ai/app/diagnose.py` narrows them with BM25, always keeping the current concept's own entries, and the judge picks one, `novel`, or `none`.
- **The model is checked, not trusted.** An id that was not offered is rejected. The evidence quote must appear word for word in the transcript, or it is dropped. A wrong idea with no evidence is marked low confidence and never acted on. If two judges name different wrong ideas, the examiner asks again instead of guessing.
- **Authored checks.** Misconception probe questions and their fixes are written by people, never generated. Chapters without a bank run the standard viva.
- **Unlisted wrong ideas** are kept as `novel` for teacher review, building a teacher-labelled dataset.

### Accounts, retrieval and lessons

- **Accounts.** A teacher or parent signs up with Supabase Auth. Students join with a class code, nickname and 4-digit PIN; the PIN is checked with scrypt and locks after 5 wrong tries, then an anonymous Supabase session is linked to the student. India's DPDP rules require verifiable parental consent for under-18s, so the adult holds the account.
- **Row Level Security does access control.** The AI service runs user queries as Supabase's `authenticated` role with the caller's verified JWT claims, so Postgres returns only a student's own vivas or a teacher's own classes. PIN hashes sit in a table no signed-in user can read.
- **Hybrid retrieval.** Our concept notes (`content/notes/`, checked against NCERT, not copied) are split into core idea, common misconception and worked example, embedded with bge-m3 (multilingual), and searched with Postgres full text plus pgvector HNSW, merged by Reciprocal Rank Fusion in one SQL function.
- **Grounded lessons.** Lessons are written only from retrieved notes and must cite them. Uncited output is rejected; an empty search refuses instead of guessing.
- **Two-judge check.** A `shaky` or `missing` verdict (the ones that send a student down to easier concepts) gets an independent second judge. If they disagree, the examiner asks the student to say more instead of scoring a coin flip.

## Quick start

### Demo (no keys)

```bash
docker compose up --build
```

Open http://localhost:3000. The screen shows **key not set**; answers are typed and scored by the keyword fallback.

### Voice

Copy `.env.example` to `.env`, set `GROQ_API_KEY` (free, no card) and run `docker compose up` again. Groq Whisper hears the answer, Groq gpt-oss-120b judges it, and the phone's own voice reads the examiner's lines.

| Variable | Effect |
|---|---|
| `SARVAM_API_KEY` | Indian-language speech-to-text and voice |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | Natural examiner voice |
| `ANTHROPIC_API_KEY` | Claude as the judge |
| `VIVA_MAX_ANSWERS` | Viva length (default 18; 6 for a quick viva) |
| `TRUST_PROXY=1` | Behind a tunnel or proxy, so per-IP rate limits see the real client |

On a phone the microphone needs HTTPS: run `cloudflared tunnel --url http://localhost:3000` and open the printed link. For another host port, add a `compose.override.yml` (see the comment in `docker-compose.yml`). Every variable is documented in [`.env.example`](.env.example).

### Full stack (accounts, diagnosis, lessons, teacher view)

```bash
npx supabase start                       # Postgres + Auth + pgvector in Docker; applies supabase/migrations
ollama pull bge-m3                       # or EMBED_PROVIDER=cloudflare with Workers AI keys
cd ai && uv sync
# ai/.env: SUPABASE_URL, SUPABASE_ANON_KEY, DATABASE_URL from `npx supabase status -o env`, and INTERNAL_TOKEN
uv run python -m scripts.ingest          # notes -> chunks + embeddings
uv run python -m app                     # AI service on :8000
cd .. && AI_URL=http://127.0.0.1:8000 INTERNAL_TOKEN=<same value> npm start
```

Deployment: [`render.yaml`](render.yaml) is a Render Blueprint for both services; data lives in Supabase (`npx supabase db push`).

## Evaluation

Evaluation sets are synthetic and written by us; no real students have been tested yet. Scripts: `ai/scripts/eval_judge.py`, `ai/scripts/eval_retrieval.py`, `ai/scripts/eval_diagnose.py` (`--offline` runs retrieval only, in CI). Results: [`ai/eval/`](ai/eval).

### Measured (1 Dec 2026, local)

| | Result |
|---|---|
| Retrieval, 60 questions (20 English, 20 Hindi, 20 Hinglish) against English notes: right concept in top 3 | **hybrid 98%**, vector 95%, keyword 60% (keyword: 0% on Hindi) |
| Retrieval, top-1 / MRR, all 60 | hybrid 0.82 / 0.90 |
| Judge vs hand labels, 40 synthetic answers (Python graph, Groq) | **90.0% accuracy** (verdict in the accepted set). Kappa is being re-measured on single-label cases only; the earlier 0.86 used a method that inflated it. |
| Auth + RLS integration tests | 7/7 (student isolation, teacher isolation, PIN lockout, device switch) |
| End-to-end through the Node app (`scripts/e2e-v2.mjs`) | teacher → class → student join → viva → history → lesson → RLS check: all pass |

Full tables: `ai/eval/retrieval.md`, `ai/eval/judge.md`. Test questions and answers are synthetic and written by us; no real students yet. The judge eval uses the chapter as it was when the answers were labelled (`test/fixtures/judge-eval-chapter.json`).

### Latency and cost

| Metric | Value |
|---|---|
| Server time per spoken turn, p50 (Groq Whisper + Groq judge, 29 Nov) | ≈ 2.1 s (speech-to-text ≈ 1.4 s, judge ≈ 0.7 s) |
| Mic release → examiner voice, phone, p50 | _to measure_ (`node scripts/stats.mjs` or `GET /api/stats`, kind `phone_release_to_voice`) |
| Judge agreement with hand labels, 40-answer eval (Groq gpt-oss-120b) | 90% (keyword fallback: 77.5%) |
| Judge prompt size per turn | ≈ 930 tokens (Groq free plan: 8,000 tokens/min) |
| Cost per 10-minute session | ₹0 on the Groq free plan; ≈ ₹12 with Sarvam speech + Claude judge (speech is 95% of it) |

## Testing

```bash
npm install
npm run db:init                   # create the local SQLite schema; node scripts/init-db.mjs --reset wipes it first
npm test                          # Node unit and route tests; no keys or network
npm run smoke                     # full HTTP loop against a running server, typed answers
node scripts/browser-check.mjs    # headless Chrome on a phone viewport: start screen, a turn, no console/CSP errors
npm run eval:judge                # judge vs 40 hand-labelled answers (needs GROQ_API_KEY)

cd ai
uv run ruff check .               # lint
uv run pytest                     # unit tests; RLS integration tests run when local Supabase is up

npm run e2e:accounts              # live end-to-end: accounts, viva, history, lesson, RLS (full stack running)
npm run e2e:diagnosis             # live end-to-end: misconception probe, report, teacher heatmap and labels
```

CI runs the Node tests on Node 22.13 and 24, a Docker build with HTTP smoke and headless-browser checks, Python lint and tests, the RLS integration tests against a local Supabase, and the offline diagnosis eval.

## Project structure

```
server/                 Node app (Fastify)
  index.js              HTTP routes; proxies accounts, lessons and teacher views to the AI service
  viva.js               Viva engine: explain → apply, prerequisite descent, stuck point, misconception probe
  examiner.js           Built-in judge (Claude or Groq), keyword fallback, spoken debrief
  misconceptions.js     Loads and validates the misconception bank; candidate pool per concept
  speech.js             Speech-to-text (Sarvam, Groq Whisper) and voice (Sarvam, ElevenLabs)
  ai.js                 Client for the AI service
  db.js, stats.js       SQLite session store; latency metrics
  i18n.js               English and Hindi strings
public/                 Phone client: plain HTML, CSS and JS, no build step
ai/                     Python AI service (FastAPI)
  app/                  auth, judge graph, diagnosis, retrieval, lessons, teacher insights
  scripts/              ingestion and evals
  eval/                 eval results
  tests/                unit and Row Level Security integration tests
content/                Concept graphs per chapter, concept notes, misconception banks
supabase/migrations/    Postgres schema and Row Level Security policies
scripts/                Smoke, browser and end-to-end checks; judge eval; stats
test/                   Node tests and fixtures
docs/wiki/              Architecture, engine, judge, speech, metrics, privacy, decisions
```

## Privacy and safety

- Audio goes to the speech-to-text provider (Groq, or Sarvam if set) and is never stored by Viva. On the viva server, only the transcript and the judgement are kept, and they are deleted after 30 days (`RETENTION_DAYS`). With accounts on, finished results and quoted wrong ideas are also kept in Supabase, which has no automatic delete job yet.
- No child's email is collected; the adult holds the account, and access is enforced by Row Level Security in Postgres.
- Probe questions and fixes are written by people. The 2-minute lesson, and the closing revision tip where a concept has no written one, are generated by the model, the lesson only from our checked notes.
- Check each provider's data-retention settings before using Viva with students. Sarvam trains on inputs by default: turn this off (Settings → Organisation → General) and set retention to 0 days.

More in [Privacy and safety](docs/wiki/Privacy-and-safety.md).

## Limitations

- Three Class 10 topics. Only Electricity has a misconception bank, and its 35 entries are drafts until a teacher verifies them. Life Processes has questions in English, Hindi, Bengali and Marathi; none of the three is certified with real students yet.
- All evaluation data is synthetic; no real students have been tested yet.
- The keyword fallback in demo mode is crude by design; real judging needs a Groq or Anthropic key.
- Not yet tested with Bengali or Marathi speakers.

## Documentation

- [Project wiki](docs/wiki/Home.md): architecture, viva engine, judge, speech, metrics, privacy, decisions, runbook
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md): security issues and student-data concerns
- [Pitch deck](docs/Viva-deck.pdf)

## License

[MIT](LICENSE)
