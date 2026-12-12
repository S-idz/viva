# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased (12 Dec 2026)

The finale build, on branch `stage-ui`; `stage` is the frozen fallback (hold to talk, 3 chapters). Not pushed yet.

### Added

- Six more NCERT Class 10 Science chapters: Chemical Reactions and Equations, Acids, Bases and Salts, Metals and Non-metals, Control and Coordination, Light: Reflection and Refraction, and Magnetic Effects of Electric Current. 9 chapters and topics are live, 79 concepts, all in English and Hindi.
- The start screen shows the whole Class 10 Science book by subject (Chemistry, Biology, Physics, in book order). Live chapters are cards with "Chapter N" (Photosynthesis: "Part of Chapter 5"); chapters 4, 7, 8, 10 and 13 are "Coming soon" chips. It opens on Photosynthesis, and the Start button stays in view.
- Noise filter. The phone sends a clip only after at least 0.4 s of voice. The server drops Whisper segments marked as likely silence, clips that are only a phrase Whisper invents from silence ("Thank you.", "Thanks for watching", "धन्यवाद"), and transcripts with no letter or digit. Drops are logged as `stt_dropped`, and an empty transcript asks the student to say it again.
- `npm run load`: a keyless load test with classes of 40 students.

### Changed

- Voice input is built in, with no setting. The mic opens by itself after each question is spoken, and a pause sends the answer (about 1.8 s of quiet after at least 0.4 s of speech). A tap sends early, or reopens the mic. After 20 s with no speech the mic closes and nothing is sent. The hands-free checkbox and hold to talk are gone.
- The screen is always in English. The language picker is now "Voice" (English or Hindi) and sets what the examiner says: the spoken lines, their captions and the voice. Concept names and the report are shown in English.
- New on-screen labels: "In your own words" and "Real-life question" for the two phases; "FOLLOW-UP · real-life question", "BACK TO BASICS → …", "NEXT → …", "CHECKING A COMMON MIX-UP", "DID I HEAR THAT RIGHT?" and "REVISE FIRST · …" for the examiner's moves. They replace the labels added earlier.
- Overview concepts are named "<topic>: the big picture" instead of "(overall)".
- The progress bar fills by answers and ends at the chapter's likely length (two per concept, at most 18). A viva still ends at 18 answers or when the route runs out. No time promise on screen.
- The judge marks a wrong answer on the topic as `missing`, never `off_topic`. Judge eval, 12 Dec 2026: Groq 36/40, keyword fallback 33/40.

## stage build (11–12 Dec 2026, before the stage-ui changes above)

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
