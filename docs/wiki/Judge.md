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

A wrong answer on the question's topic is `missing`, never `off_topic`. `off_topic` is only for an answer about something unrelated.

## Prompt size and rate limits (measured 29 Nov, real Groq key)

| | Prompt tokens per turn | Result |
|---|---|---|
| Full concept graph in the system prompt | ≈ 2,100 | Free plan's 8,000 tokens/min → **429 on the 6th rapid turn** |
| Only the current node's `core` | **911–954** | Fits a normal session's pace |

- **429 handling**: if Groq says "try again in X s" with X ≤ 12, wait once and retry; otherwise fail. The turn then asks the student to say it again without moving the engine.
- **Latency**: judge p50 ≈ 800–960 ms (620–1,100 ms, one outlier at 2.5 s). A debrief turn takes ≈ 1.3 s.
- **System prompt is fully static** (no chapter line), so it is identical every turn and can be prefix-cached. The user message keeps only the last 2 turns, each cut to 200 characters. Estimated ≈ 815 prompt tokens per turn.
- A bare "pata nahi" (≤ 7 words) or an empty answer is judged locally: 0 tokens, no network.

## Time budget and fallback

- `JUDGE_TIMEOUT_MS`, default **4000**. When it runs out, the request is aborted and the keyword judge answers (`source: 'fallback'`, with a `fallback_reason` and a `[judge] … using keyword judge` log line). `judge()` never throws or hangs a turn.
- A malformed verdict gets one retry, then falls back.
- A 429 waits only if the window frees up inside the budget; otherwise it falls back immediately.
- Output is validated: assessment enum, `words_score` clamped to 1–5, `heard_clearly` kept consistent with `unclear`, and an `ack` that grades or praises is replaced with "Theek hai."
- Claude: structured JSON output, cached system block. Haiku 5.5 caches only prompts ≥ 512 tokens, and this one is ≈ 450, so it probably won't cache.

## Eval (29 Nov, Groq gpt-oss-120b, 40 synthetic answers)

`test/fixtures/judge-eval.json`: 40 made-up answers across all 7 concepts, explain and apply. About 10 are in Devanagari and about 20 in Hinglish. They include mishears, Whisper filler, cut-offs, recited answers, off-topic answers and several ways of saying "don't know".

| Version | Assessment accuracy | Own-words in range | Avg prompt tokens | p50 latency |
|---|---|---|---|---|
| Current rubric (kept) | **36/40 (90%)** | 90.5% | 843 | 961 ms |
| Rewritten rubric with a code-mix glossary (rejected) | 36/40 (90%) | 85.7% | 946 | 921 ms |
| Keyword judge, before → after tuning | 37.5% → **77.5%** | 62% → 95% | 0 | ~0 |

**Re-run, 12 Dec 2026:** Groq 36/40, keyword fallback 33/40.

- The keyword judge was tuned on this same set, so expect lower accuracy on new answers.
- Both model versions still miss two cases: "white part gets no sunlight" is marked solid (should be missing or shaky), and confusing diffusion with water transport is marked shaky (should be missing).

Run it: `npm run eval:judge` (uses `.env`). `node scripts/eval-judge.mjs --mock` runs the keyword judge only; `--old` runs the previous prompt. Also available: `--pace`, `--limit`, `--only`.

## Known issues / next

- Add a `revise` line to each concept in `content/*.json` (e.g. "NCERT Activity 6.1: destarched leaf aur iodine test dobara padho"). The debrief then uses it word for word, with no model call. Until then the tip prompt must name the concept and give one NCERT step, with a 6 s budget.
- When the keyword judge stands in for the model (`source: fallback`), a `missing` or `shaky` verdict becomes a read-back, within the same retry budget, instead of a descent. A fallback `solid` stands.
- Not yet evaluated on real Hinglish **audio** (the eval above is transcript text).
