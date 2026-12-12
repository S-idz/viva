# Team workflow

## Repo

- One folder, one long-lived branch: **`main`** on `github.com/S-idz/viva`.
- For the finale (13 Dec 2026): `stage-ui` is the finale build and `stage` the frozen fallback. Neither is pushed yet.
- Short branches (`feat/…`, `fix/…`, `content/…`, `docs/…`) for anything bigger than a small fix. Open a PR; CI must pass.
- Commit small and often, with an imperative subject. Record user-facing changes in [CHANGELOG.md](../../CHANGELOG.md).
- Releases: bump the version in `package.json` and `ai/pyproject.toml`, move the changelog's *Unreleased* entries under the new version, tag `vX.Y.Z` and publish a GitHub Release.

## CI

`.github/workflows/ci.yml`: ESLint and tests on Node 22.13 and 24; a Docker build, keyless boot, HTTP smoke test and headless-browser check; Python lint, unit tests, Row Level Security integration tests against a local Supabase, and the offline diagnosis eval. Dependabot opens update PRs for npm, Python (uv), Docker and GitHub Actions. Review them; don't auto-merge.

## File ownership when several people or agents work at once

Split by file, and commit only your own paths (`git commit -- <paths>`). Never run `git add -A` or `git stash` in a shared folder.

| Area | Files |
|---|---|
| Speed and ops | `server/index.js`, `server/speech.js`, `server/stats.js`, `public/`, Docker files, `render.yaml` |
| AI service | `ai/`, `supabase/migrations/` (never edit an applied migration's SQL; add a new file) |
| Content | `content/` (concept graphs, notes, misconception banks) |
| Judge | `server/examiner.js`, `scripts/eval-judge.mjs`, `test/examiner.test.js` |
| Engine and tests | `server/viva.js`, `server/db.js`, `test/` |
| Docs | `README.md`, `docs/wiki/`, `CONTRIBUTING.md`, `.github/` |

## Definition of done

- `npm run lint`, `npm test` and `npm run smoke` pass; for `ai/` changes, `uv run ruff check .` and `uv run pytest` pass
- Any changes to what student data is sent or stored are reflected in [Privacy and safety](Privacy-and-safety.md) and the README
- The relevant wiki page is updated in the same commit
