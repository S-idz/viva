# Privacy and safety

Viva's users are minors, and their voice is personal data.

## What happens to data

| Data | Where it goes | Kept? |
|---|---|---|
| Audio | Sent to the STT provider (Groq, or Sarvam if set) for transcription | **Never stored by Viva** |
| Transcript, judgement | SQLite on the container volume | Per session ID; deleted after 30 days (`RETENTION_DAYS`, pruned daily) |
| Finished result, quoted wrong ideas | Supabase Postgres (only when accounts are on) | No automatic delete yet: add a retention job before any school |
| Transcript text | Sent to the judge provider (Groq or Anthropic) | Subject to the provider's policy |
| Identity | Anonymous viva: none. With accounts: teacher email; student nickname and a hashed 4-digit PIN (no child email or phone) | Until the account is deleted |

## Before any real student uses it

- [ ] Sarvam (if used): Settings → Organisation → General → **turn off training on inputs**, set **retention to 0 days**. Sarvam trains on inputs by default.
- [ ] Check Groq's and Anthropic's data-retention settings for the account in use.
- [ ] **Written parental consent** for the user test and for any filming.
- [ ] First names only in notes, README and video. Upload the video unlisted.
- [ ] Never commit real recordings or transcripts. Tests use made-up students.

## Regulation (India, DPDP)

- The DPDP Rules were notified on 13 Nov 2025. **Verifiable parental consent** for children's data becomes a live duty on **13 May 2027**. A paying parent's UPI identity is the leading reading of "reliable identity details".
- Per-student stuck-point analytics counts as behavioural monitoring of a child: it needs parental consent and must never be used for ads.
- There is no startup exemption, and penalties go up to ₹200 crore.

## Security

Report issues privately (see `SECURITY.md`). Keys live only in `.env`, which is git-ignored.
