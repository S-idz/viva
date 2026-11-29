# Viva wiki

Project wiki for **Viva**, our entry in the *India Runs on Voice* hackathon (Scaler × Wispr Flow), Round 2, theme **Inclusive education**.

> India examines 3.7 crore Class 9–10 students in writing and never asks one of them to explain aloud.
> Viva is a 10-minute spoken viva that finds the exact concept where a student's understanding stops.

These pages are plain Markdown. They render on GitHub, and you can open `docs/wiki/` as a folder in Obsidian.

## Pages

| Page | What it covers |
|---|---|
| [Product](Product.md) | Problem, who it is for, what it replaces, what v0 does and does not do |
| [Hackathon](Hackathon.md) | Event, dates, the judges' rules, deliverables, submission checklist |
| [Architecture](Architecture.md) | Components, the turn pipeline, providers, data model |
| [Viva engine](Viva-engine.md) | Concept graph, routing rules, stuck point, the two scores |
| [Judge](Judge.md) | How each answer is judged, the prompt, schema, cost, rate limits, fallback |
| [Speech](Speech.md) | Speech-to-text and voice providers, the recorder, limits |
| [Metrics](Metrics.md) | Latency and cost, measured, and how to measure on a phone |
| [Privacy and safety](Privacy-and-safety.md) | Child data, provider settings, DPDP, consent |
| [Runbook](Runbook.md) | Run locally, on a phone, in Docker; tests; troubleshooting |
| [Demo script](Demo-script.md) | The 3-minute video and the live demo flow |
| [Decisions](Decisions.md) | Decision log: what we chose, why, and what we rejected |
| [Roadmap](Roadmap.md) | After Round 2: finale build and beyond |
| [Team workflow](Team-workflow.md) | Branches, commits, CI, who owns which files |

## Status (29 Nov 2026)

- Repo: `github.com/S-idz/viva`, branch `main`, CI on every push.
- One chapter works end to end: Photosynthesis (NCERT Class 10, Life Processes), 7 concepts.
- Free path is live: Groq Whisper → Groq gpt-oss-120b judge → the phone's own voice. Paid upgrades: Sarvam (speech), Claude Haiku 5.5 (judge).
- Boots with no keys (demo mode: typed answers, keyword judge), as the rules require.
- Round 2 submission is due **30 Nov 23:59 IST**. See [Hackathon](Hackathon.md).
