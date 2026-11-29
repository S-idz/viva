# Decisions

Newest first. Format: decision · why · rejected alternatives.

| Date | Decision | Why | Rejected |
|---|---|---|---|
| 29 Nov | Debrief scores and stuck point are spoken from code; the LLM writes only the tip | The model invented a score ("4/5") when given the report JSON | Letting the model write the whole debrief |
| 29 Nov | Send only the current node's `core` to the judge, not the whole graph | 2,100 → ~930 prompt tokens; stays under Groq's free 8k tokens/min | Full graph in a cached prefix (fine on Claude, too big for Groq free) |
| 29 Nov | Free default stack: Groq Whisper + Groq gpt-oss-120b + phone voice; Sarvam and Claude as optional upgrades | ₹0 to run and demo; anyone can get a key without a card | Paid-only stack (≈ ₹12/session, signup credit runs out after ~8 sessions) |
| 29 Nov | One repo folder, one branch `main`, CI must be green | Avoid lost work across copies; judges clone `main` | Worktrees per task |
| 28 Nov | The routing state machine lives in code; the model only labels | The stuck point must be right and repeatable on camera; testable without keys | LLM-driven routing |
| 28 Nov | Own-words score comes from the transcript only | REST STT has no word timings, so prosody claims couldn't be backed up | Hesitation or self-correction signals in v0 |
| 28 Nov | Hero = descent to a stuck point; lead with the "what it replaces" sentence | The organisers' own "avoid" example is "spoken quizzes in a student's own language" | Pitching it as a spoken quiz |
| 27 Nov | One container, Fastify + `node:sqlite`, no frontend build step | Fastest path to `docker compose up` working keyless | Vite/React, Postgres |
| 27 Nov | First chapter: Photosynthesis, NCERT Class 10 | Rich prerequisite chain (diffusion, xylem, energy) for a visible descent | A full Life Processes chapter (20 nodes) in v0 |
