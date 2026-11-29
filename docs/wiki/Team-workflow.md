# Team workflow

## Repo

- One folder, one long-lived branch: **`main`** on `github.com/S-idz/viva`.
- Short branches (`feat/…`, `fix/…`, `content/…`, `docs/…`) for anything bigger than a small fix. Open a PR; CI must pass.
- Commit small and often, with an imperative subject. The judges check for our own code inside 27–30 Nov, so don't squash.

## CI

`.github/workflows/ci.yml`: tests on Node 22.13 and 24, then a Docker build, keyless boot and HTTP smoke test. Dependabot opens weekly or monthly update PRs. Review them; don't auto-merge during the hackathon.

## File ownership when several people or agents work at once

Split by file, and commit only your own paths (`git commit -- <paths>`). Never run `git add -A` or `git stash` in a shared folder.

| Area | Files |
|---|---|
| Speed and ops | `server/index.js`, `server/speech.js`, `server/stats.js`, `public/`, Docker files |
| Judge | `server/examiner.js`, `scripts/eval-judge.mjs`, `test/examiner.test.js` |
| Engine and tests | `server/viva.js`, `server/db.js`, `test/` |
| Docs | `README.md`, `docs/wiki/`, `CONTRIBUTING.md`, `.github/` |

## Definition of done

- `npm test` and `npm run smoke` pass
- Any changes to what student data is sent or stored are reflected in [Privacy and safety](Privacy-and-safety.md) and the README
- The relevant wiki page is updated in the same commit
