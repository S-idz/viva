# Metrics

## Latency

The number that matters is **mic closes → examiner starts speaking**, measured on a real phone.

| Stage | Measured 29 Nov (Groq free path) | Measured 12 Dec 2026 (laptop, with keys) |
|---|---|---|
| STT: Groq Whisper, 9 s English WAV | 1.36–1.6 s | ≈ 0.55 s per turn |
| Judge: Groq gpt-oss-120b | p50 ≈ 0.8 s (0.62–1.1 s, outlier 2.5 s) | ≈ 0.85 s (timeout 4 s, then keyword fallback) |
| Voice (TTS) | – | 0.1–0.75 s |
| Server total per spoken turn | ≈ 2.1–2.4 s | ≈ 1.5 s |
| Debrief turn | ≈ 1.3 s | – |
| **Phone: mic closes → first voice, p50** | _to measure on a phone_ | _to measure on a phone_ |

How it's measured:

- Every `/api/turn` response carries `ms` (per stage), and the server logs it.
- The phone posts mic-close → first-voice to `POST /api/metric` (kind `phone_release_to_voice`).
- `GET /api/stats` (or `node scripts/stats.mjs`) prints p50/p90 per kind.

Target: p50 under 3 s. Above 5 s, consider streaming.

## Load (12 Dec 2026, keyless)

`npm run load`, 18 turns per viva, keyword judge, so it measures the Node app and SQLite, not the providers:

| Students | p50 per turn | Errors |
|---|---|---|
| 40 | 28 ms | 0 |
| 120 | 89 ms | 0 |

## Cost per session (a full 18-answer session, roughly 10 minutes)

| Setup | Cost |
|---|---|
| Free path (Groq + phone voice) | ₹0 within the Groq free tier (20 speech requests/min; 8,000 tokens/min on gpt-oss-120b) |
| Sarvam speech + Claude judge | ≈ ₹12 (STT ₹2.5, TTS ₹9, Haiku ₹0.5); speech is 95% |

## Quality (to fill before submission)

| Metric | Value |
|---|---|
| Judge agreement with hand labels (40-answer eval set, Groq gpt-oss-120b, 12 Dec 2026) | **36/40**; keyword fallback 33/40. See [Judge](Judge.md) |
| Word error rate on Hinglish clips | _pending_ |
| Students who finished a session unaided | _pending_ |
