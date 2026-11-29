# Metrics

## Latency

The number that matters is **mic release → examiner starts speaking**, measured on a real phone.

| Stage | Measured 29 Nov (Groq free path) |
|---|---|
| STT: Groq Whisper, 9 s English WAV | 1.36–1.6 s |
| Judge: Groq gpt-oss-120b | p50 ≈ 0.8 s (0.62–1.1 s, outlier 2.5 s) |
| Server total per spoken turn | ≈ 2.1–2.4 s |
| Debrief turn | ≈ 1.3 s |
| **Phone: mic release → first voice, p50** | _to measure on a phone_ |

How it's measured:

- Every `/api/turn` response carries `ms` (per stage), and the server logs it.
- The phone posts mic-release → first-voice to `POST /api/metric`.
- `GET /api/stats` (or `node scripts/stats.mjs`) prints p50/p90 per kind.

Target: p50 under 3 s. Above 5 s, consider streaming.

## Cost per 10-minute session

| Setup | Cost |
|---|---|
| Free path (Groq + phone voice) | ₹0 within the Groq free tier (8,000 tokens/min on gpt-oss-120b) |
| Sarvam speech + Claude judge | ≈ ₹12 (STT ₹2.5, TTS ₹9, Haiku ₹0.5); speech is 95% |

## Quality (to fill before submission)

| Metric | Value |
|---|---|
| Judge agreement with hand labels (40-answer eval set, Groq gpt-oss-120b) | **90%** (36/40); keyword fallback 77.5%. See [Judge](Judge.md) |
| Word error rate on Hinglish clips | _pending_ |
| Students who finished a session unaided | _pending_ |
