# Security policy

Viva records students' spoken answers, so a bug that leaks transcripts or audio is a security bug.

## Reporting

Use **Security → Report a vulnerability** on this repository (a private advisory). Please do not open a public issue.
Include what you found, how to reproduce it, and what data it exposes. Expect a reply within 3 working days.

## In scope

- Exposure of transcripts, judgements or session data (`/api/session/:id`, the SQLite volume)
- Audio being stored or forwarded anywhere other than Sarvam for transcription
- Leaked API keys (`SARVAM_API_KEY`, `ANTHROPIC_API_KEY`) through logs, responses or the client
- Prompt injection through a spoken answer that changes scoring or routing

## Handling keys

Keys live only in `.env`, which is git-ignored. If a key is ever committed, rotate it at the provider first, then remove it from history.
