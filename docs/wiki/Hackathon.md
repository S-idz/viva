# Hackathon

**India Runs on Voice**, by Scaler × Wispr Flow. Round 2 theme: **Inclusive education**.

> Record of the Round 2 rules and submission (30 Nov 2026, tag `round2-submission`). For the current state, see the [README](../../README.md) and the [Roadmap](Roadmap.md).

## Dates

| What | When (IST) |
|---|---|
| Round 2 build window opened | 27 Nov 2026 |
| **Round 2 submission closes** | **30 Nov 2026, 23:59**. You can submit only once |
| Live link may stay up until | 2 Dec 2026 |
| Results | 2 Dec 2026 |
| Finale (in person, Bengaluru) | 13 Dec 2026 |

## Judges' build rules (from the dashboard, 28 Nov)

1. **Code on GitHub, public.** They start the app from the repo; if it doesn't start, the entry stops there.
   - `docker-compose.yml` starts it with one command.
   - A port is published in compose (we use `3000:3000`), and it must show the app, not a default page.
   - It must start and show its main screen **without any keys and without a `.env`**. A "key not set" message is fine.
   - `.env.example` lists every variable with a placeholder.
   - **About 300+ lines of our own code written during the hackathon.** Commits must be dated inside the window.
2. **Demo video** on YouTube, public or unlisted, **3:00 or less**, showing the product working.
3. **Pitch deck PDF.** They read the words, not the pictures. It must cover these four sections:
   - Problem and solution
   - Who it is for
   - What it depends on (including what happens if those services get costly or stop working)
   - Launch plan
4. **Live link** (optional, small bonus).
5. They also ask us to **test with a few real users, unaided**.

## Submission checklist

- [ ] **Repo is public.** It's private right now, so flip it before submitting: Settings → General → Danger zone → Change visibility
- [ ] Fresh clone on a machine with no `.env` runs `docker compose up`, and http://localhost:3000 shows the main screen
- [ ] CI is green on `main`
- [ ] `.env.example` matches every variable the code reads
- [ ] `git log` shows our own commits inside 27–30 Nov
- [ ] No keys anywhere in the git history (`git log -p | grep -i "api_key="` shows only empty placeholders)
- [ ] README: one-line claim, run steps, architecture, measured latency, the user-test table, limitations
- [ ] User test: 2–5 students, unaided, notes recorded (first names only, parental consent)
- [ ] Video ≤ 3:00 uploaded (unlisted), link in the README
- [ ] Deck PDF with the four sections, every key point written as text
- [ ] Live link (optional), with the URL in the README
- [ ] Submitted; confirmation screenshot saved

## What the judge must see in 60 seconds

The **descent to a stuck point**, not a quiz. In the video and on the README's first lines, the examiner probes the student's own sentence, then visibly goes back one concept. See [Demo script](Demo-script.md).
