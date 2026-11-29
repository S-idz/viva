# Runbook

## Run with Docker (what the judges do)

```bash
docker compose up --build
```

Open http://localhost:3000. With no `.env`, answers are typed and the keyword judge scores them.

## Run without Docker

```bash
npm install
cp .env.example .env      # set GROQ_API_KEY for the free voice loop
npm start                 # loads .env if present
```

## On a phone

The mic needs HTTPS:

```bash
cloudflared tunnel --url http://localhost:3000
```

Open the printed `https://…trycloudflare.com` link on the phone.

## Tests and checks

```bash
npm test                               # all test/**/*.test.js, no keys or network
npm run smoke                          # full HTTP loop against a running server (typed answers)
node scripts/clip.mjs answer.wav       # send one recorded clip as a turn (needs an STT key)
node scripts/stats.mjs                 # latency p50/p90
```

CI runs the tests on Node 22.13 and 24, builds the Docker image, boots it keyless and runs the smoke test.

## Environment variables

See `.env.example`. The main ones are `GROQ_API_KEY`, `SARVAM_API_KEY` and `ANTHROPIC_API_KEY`. Optional: `GROQ_MODEL`, `GROQ_STT_MODEL`, `GROQ_STT_LANGUAGE`, `CLAUDE_MODEL`, `TTS_SPEAKER`, `STT_LANGUAGE`, `STT_MODE`, `PORT`, `DB_PATH`, `LOG_LEVEL`, `RETENTION_DAYS` (default 30), `JUDGE_TIMEOUT_MS` (default 4000).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Screen says "key not set" | Expected with no `.env`. Add `GROQ_API_KEY` |
| 503 "No speech-to-text key set" | Audio was sent with no STT key. Type, or set a key |
| Examiner keeps asking "say it again" | Groq 429 (8,000 tokens/min on the free plan). Slow down or use a paid key |
| Mic doesn't work on the phone | The page isn't on HTTPS. Use the cloudflared link |
| No voice on iPhone | Tap once first; iOS needs a gesture to unlock speech |
| `npm test` finds nothing | Run from the repo root; it uses the glob `test/**/*.test.js` |
