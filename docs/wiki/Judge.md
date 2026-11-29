# Judge

`server/examiner.js`. It labels one answer; it never picks the next question.

## Providers, in priority order

1. **Claude Haiku 5.5** (`claude-haiku-5-5`) if `ANTHROPIC_API_KEY` is set. Thinking off, low effort, JSON-schema output, cached system prompt.
2. **Groq `openai/gpt-oss-120b`** if `GROQ_API_KEY` is set. JSON-schema output, `reasoning_effort: low`.
3. **Keyword fallback** (`mockJudge`): demo mode, and the safety net when a provider fails.

## Output schema

| Field | Meaning |
|---|---|
| `heard_clearly` | false only for an apparent recognition error |
| `assessment` | `solid` · `shaky` · `missing` · `dont_know` · `off_topic` · `unclear` |
| `words_score` | 1–5, own words vs recited. Judges expression, not correctness |
| `evidence` | Short quote or reason |
| `ack` | Neutral spoken acknowledgement, ≤ 6 words. Never praise or correct |
| `readback_say` | Only when not heard clearly: "Maine suna: '…'. Kya yahi kehna tha?" |

The transcript may be in Devanagari, Latin script or both. The judge judges meaning, not script.

## Prompt size and rate limits (measured 29 Nov, real Groq key)

| | Prompt tokens per turn | Result |
|---|---|---|
| Full concept graph in the system prompt | ≈ 2,100 | Free plan's 8,000 tokens/min → **429 on the 6th rapid turn** |
| Only the current node's `core` | **911–954** | Fits a normal session's pace |

- **429 handling**: if Groq says "try again in X s" with X ≤ 12, wait once and retry; otherwise fail. The turn then asks the student to say it again without moving the engine.
- **Latency**: judge p50 ≈ 800 ms (620–1,100 ms, one outlier at 2.5 s). A debrief turn takes ≈ 1.3 s.

## Known issues / next

- The debrief tip quality is mediocre (it suggested "a balloon" for diffusion). Tune it to name the concept and give one concrete NCERT revision step.
- Not yet evaluated on real Hinglish audio or Devanagari transcripts.
- Eval set and a judge time budget, with fallback to the keyword judge, are in progress (`scripts/eval-judge.mjs`, `test/examiner.test.js`).
