# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- ESLint for the Node app, browser client and tests (`npm run lint`).
- Dependabot for the AI service's Python dependencies and Docker image.
- On-screen label for the examiner's move in the viva room: "PROBE · apply it", "GOING BACK → concept" (the progress track flashes), "NEXT → concept", "CHECKING AN IDEA", and "STUCK POINT · concept" at the end, in English and Hindi. `/api/turn` returns it as `move`.
- The Start button stays disabled until the chapter list has loaded, so an early tap no longer starts a viva with no chapter.
- Friendly messages when an answer or a viva start fails, in the student's language (too many requests, server busy or waking up, no internet), instead of raw server text and status codes.
- When the microphone cannot be used, the start of the viva says why: the page needs an https link, or the browser cannot record audio.
- A countdown on the talk button for the last 5 seconds before a recording is cut at 28 seconds.
- The Back button in the viva room is translated.
- Life Processes chapter: 20 concepts (nutrition, respiration, transportation, excretion) with prerequisites, in English, Hindi, Bengali and Marathi.

### Changed

- `@anthropic-ai/sdk` updated to 1.19.

### Fixed

- The install manifest's theme colour now matches the page (#0f3d2e).

- A test that checks English questions contain no Hinglish could never fail: its regular expression held literal backspace characters instead of word boundaries.
- A cookie with malformed percent-encoding no longer turns every request that carries it into a 500; the bad cookie is skipped.

### Security

- Low-severity advisory in `minimatch` (pulled in by `@fastify/static`) resolved; `npm audit` reports 0 vulnerabilities.

## [0.2.0] - 2026-12-10

### Added

- **Misconception diagnosis.** A bank of 35 named Electricity misconceptions (`content/misconceptions/`). The judge names the wrong idea behind an answer with an evidence quote; the examiner asks an authored probe question to confirm or clear it; the report shows each confirmed wrong idea with the student's words and its fix.
- **Teacher view.** A class misconception heatmap and one-tap agree/disagree labels on each diagnosis, enforced by Row Level Security.
- **Python AI service** (`ai/`, FastAPI): LangGraph judge with a second opinion on borderline verdicts, hybrid retrieval (Postgres full text + pgvector, bge-m3), and grounded 2-minute lessons that must cite their notes.
- **Accounts.** Teachers and parents sign up; students join with a class code, nickname and PIN (scrypt, lockout after 5 tries). History screen for past vivas.
- Supabase schema with Row Level Security, and integration tests for student and teacher isolation.
- Evals for the judge, retrieval and diagnosis (`ai/eval/`); offline diagnosis eval in CI.
- End-to-end scripts: `npm run e2e:accounts`, `npm run e2e:diagnosis`.
- Render Blueprint for both services.

### Changed

- The judge agreement score is reported on single-label cases only; the earlier kappa of 0.86 used a method that inflated it and is withdrawn.

### Security

- The AI service refuses every call when `INTERNAL_TOKEN` is unset, instead of accepting unauthenticated calls.
- Session transcripts are served only with the operator's `x-admin-token`.

## [0.1.0] - 2026-11-30

First release, submitted to Round 2 of the India Runs on Voice hackathon (tag `round2-submission`).

### Added

- Spoken viva in English or Hindi: hold to talk, explain, then apply; prerequisite descent to the stuck point.
- Judge with Claude or Groq, keyword fallback in demo mode, two scores and a spoken debrief.
- Speech-to-text with Sarvam or Groq Whisper; voice with Sarvam, ElevenLabs or the phone's own voice.
- Two NCERT Class 10 chapters: Photosynthesis and Electricity.
- Docker image, CI with smoke and headless-browser checks.

[0.2.0]: https://github.com/S-idz/viva/compare/round2-submission...v0.2.0
[0.1.0]: https://github.com/S-idz/viva/releases/tag/round2-submission
