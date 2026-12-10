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

## v2: accounts, retrieval and the AI service (branch `v2`)

v2 adds a Python AI service (`ai/`) next to the Node app. Node keeps the screens and voice; Python does auth, retrieval, grounded lessons and judging. With `AI_URL` unset, the app behaves exactly as v1.

```
Phone browser ── Node/Fastify (screens, voice, httpOnly session cookies)
                    │ x-internal-token + user's Supabase JWT
                 FastAPI viva-ai ── LangGraph judge (Groq gpt-oss-120b, second opinion gpt-oss-20b / Claude)
                    │               hybrid retrieval → grounded 2-minute lesson
                 Supabase Postgres: Auth, Row Level Security, pgvector (bge-m3, 1024 dims)
```

- **Accounts without a child's email.** A teacher or parent signs up (Supabase Auth). Students join with a class code, nickname and 4-digit PIN; the server checks the PIN (scrypt, lockout after 5 wrong tries), then opens an anonymous Supabase session and links it to the student. India's DPDP rules need verifiable parental consent for under-18s, so the adult holds the account.
- **Row Level Security does the access control.** The AI service runs user queries as Supabase's `authenticated` role with the caller's verified JWT claims, so Postgres itself returns only a student's own vivas, or a teacher's own classes. PIN hashes sit in a table no signed-in user can read. Tested in `ai/tests/test_auth_rls.py`.
- **Hybrid retrieval.** Our own concept notes (`content/notes/`, English, checked against NCERT, not copied) are split into core idea, common misconception and worked example, embedded with **bge-m3** (multilingual) and searched with Postgres full text + pgvector HNSW, merged by Reciprocal Rank Fusion (Supabase's pattern) in one SQL function.
- **Grounded lessons.** After a viva, a signed-in student gets a 2-minute lesson on the stuck concept, written only from retrieved notes; it must cite them, uncited output is rejected, and an empty search refuses instead of guessing.
- **Judge as a LangGraph graph.** One model judges; a `shaky`/`missing` verdict (the ones that send a student down to easier concepts) gets an independent second judge. If they disagree on whether the idea is missing, the examiner asks the student to say more instead of scoring a coin flip. Routing stays in code.

## v3: naming the wrong idea (misconception diagnosis)

v2 finds *where* understanding stops. v3 says *what the wrong idea is*: "You think current gets used up in the bulb."

```
answer ─► retrieve ─► judge ─► validate ─► engine (code) ─► probe ─► confirm / clear ─► report + fix
          BM25 over   names a   id must be   confident +       authored   solid = cleared
          the bank,   bank id,  offered;     evidenced only;   question   shaky/missing =
          <= 8 shown  quote,    quote must   max 3 per viva               confirmed
                      confidence be in the transcript
```

- **Misconception bank** (`content/misconceptions/electricity.json`): 35 named wrong ideas, 5 per concept, from physics-education research (Shipstone; McDermott and Shaffer). Each has student phrasings (English, Hinglish, Hindi), one *discriminating probe* whose answer differs between the wrong idea and the right one, and an authored fix in English and Hindi. All marked `draft` until a teacher verifies them. `test/misconceptions.test.js` enforces completeness.
- **Retrieve, then judge.** The server sends the concept's candidates plus its prerequisites' (a wrong idea often sits one level down). `ai/app/diagnose.py` narrows them with BM25, always keeping the current concept's own entries, and the judge picks one, `novel`, or `none`.
- **The model is checked, not trusted.** An id that was not offered is rejected. The evidence quote must appear word for word in the transcript, or it is dropped. A named wrong idea with no evidence is marked low confidence and never acted on. Two judges naming different wrong ideas means the examiner asks again instead of guessing.
- **Code routes, content speaks.** Probe questions and fixes are authored text, never generated, so a child only ever hears checked content. Probes are capped at 3 per viva. Chapters without a bank run exactly as before.
- **Report.** The result screen and spoken debrief show each confirmed wrong idea with the student's own words as evidence, plus its fix. Wrong ideas the bank does not list are kept as `novel` for teacher review: the start of a teacher-labelled dataset.

Evals: `ai/scripts/eval_diagnose.py` (unseen synthetic answers plus correct-answer controls; `--offline` for retrieval only, run in CI). Results: `ai/eval/diagnose.md`.

### Measured (1 Dec 2026, local)

| | Result |
|---|---|
| Retrieval, 60 questions (20 English, 20 Hindi, 20 Hinglish) against English notes: right concept in top 3 | **hybrid 98%**, vector 95%, keyword 60% (keyword: 0% on Hindi) |
| Retrieval, top-1 / MRR, all 60 | hybrid 0.82 / 0.90 |
| Judge vs hand labels, 40 synthetic answers (Python graph, Groq) | **90.0% accuracy** (verdict in the accepted set). Kappa is being re-measured on single-label cases only; the earlier 0.86 used a method that inflated it. |
| Auth + RLS integration tests | 7/7 (student isolation, teacher isolation, PIN lockout, device switch) |
| End-to-end through the Node app (`scripts/e2e-v2.mjs`) | teacher → class → student join → viva → history → lesson → RLS check: all pass |

Full tables: `ai/eval/retrieval.md`, `ai/eval/judge.md`. Test questions and answers are synthetic and written by us; no real students yet. The judge eval uses the chapter as it was when the answers were labelled (`test/fixtures/judge-eval-chapter.json`).

### Run v2 locally

```bash
npx supabase start                       # Postgres + Auth + pgvector in Docker; applies supabase/migrations
ollama pull bge-m3                       # or EMBED_PROVIDER=cloudflare with Workers AI keys
cd ai && uv sync
# ai/.env: SUPABASE_URL, SUPABASE_ANON_KEY, DATABASE_URL from `npx supabase status -o env`
uv run python -m scripts.ingest          # notes -> chunks + embeddings
uv run python -m app                     # AI service on :8000
cd .. && AI_URL=http://127.0.0.1:8000 npm start
```
Tests: `cd ai && uv run pytest` (offline unit tests; RLS tests run when local Supabase is configured). Evals: `uv run python -m scripts.eval_retrieval`, `uv run python -m scripts.eval_judge`.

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
| `server/index.js` | Fastify routes: `/api/health`, `/api/session`, `/api/turn`, `/api/session/:id` (report; transcripts only with `x-admin-token`) |
| `server/viva.js` | Viva engine: explain → apply, prerequisite descent, stuck point, scores, misconception probe → confirm/clear |
| `server/misconceptions.js` | Misconception bank: load and validate at boot, candidate pool per concept |
| `ai/app/diagnose.py` | BM25 candidate retrieval and the evidence-quote check (pure, no I/O) |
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
