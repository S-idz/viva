# Viva wiki

Project wiki for **Viva**, built for the *India Runs on Voice* hackathon (Scaler × Wispr Flow), theme **Inclusive education**.

> India examines 3.7 crore Class 9–10 students in writing and never asks one of them to explain aloud.
> Viva is a spoken viva that finds where a student's understanding stops, and names the wrong idea behind it.

These pages are plain Markdown. They render on GitHub, and you can open `docs/wiki/` as a folder in Obsidian.

## Pages

| Page | What it covers |
|---|---|
| [Product](Product.md) | Problem, who it is for, what it replaces, what the first release does and does not do |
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
| [Roadmap](Roadmap.md) | What comes next |
| [Team workflow](Team-workflow.md) | Branches, commits, CI, who owns which files |

## Status (12 Dec 2026)

- Release 0.2.0 on `main`; see the [changelog](../../CHANGELOG.md). CI runs on every push.
- The finale build is the `stage-ui` branch; `stage` is the frozen fallback (hold to talk, 3 chapters). Neither is pushed, so the public Render link runs older code.
- NCERT Class 10 Science: 9 live chapters and topics, 79 concepts, all in English and Hindi. Electricity has a 35-entry misconception bank (drafts until a teacher verifies them).
- The screen is in English; the examiner speaks English or Hindi. The mic opens by itself after each question, and a pause sends the answer.
- Optional Python AI service adds accounts, misconception diagnosis, grounded lessons and the teacher heatmap. These need `AI_URL` and Supabase and are not part of the standalone app used in the finale demo.
- Boots with no keys (demo mode: typed answers, keyword judge).
- Pages written before 30 Nov describe the first release; the [README](../../README.md) is current.
