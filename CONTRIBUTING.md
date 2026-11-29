# Contributing

## Setup

Node 22.13 or newer (it uses the built-in `node:sqlite`).

```bash
npm install
npm test                 # engine tests, no keys or network
npm start                # http://localhost:3000, demo mode without a .env
node scripts/smoke.mjs   # full HTTP loop against the running server
```

## Workflow

1. Branch from `main`: `feat/…`, `fix/…`, `content/…`, `docs/…`.
2. Keep commits small, with an imperative subject line (`Add Class 9 motion chapter`).
3. Open a pull request. CI runs the tests on Node 22 and 24, builds the Docker image and runs the smoke test; it must be green to merge.

## Ground rules

- **The model only judges.** Routing through the concept graph stays deterministic in `server/viva.js`, and every routing change gets a scripted test in `test/viva.test.js`.
- **New chapters** go in `content/<chapter>.json`, with an explain and an apply question for every concept.
- **Student data:** never add logging of audio or transcripts beyond what the README Privacy section describes. Never commit a real student's recording or transcript; use made-up students in tests.
- No build step for `public/`. Plain HTML, CSS and JS.
