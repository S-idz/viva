# Viva engine

`server/viva.js`: pure, deterministic and tested without keys (`test/viva.test.js`).

## Concept graph

One JSON file per chapter in `content/`. Each node has an id, a name, a `core` idea (what the judge compares against), an explain question, an apply question and its prerequisites.

Photosynthesis (v0):

```
photosynthesis (root)
├── light_chlorophyll ── energy_conversion
├── co2_entry ────────── diffusion
├── water_transport
└── food_storage
```

## Routing

For the current concept the engine asks **explain**, then **apply**. The judge returns one of these labels:

| Label | Meaning |
|---|---|
| `solid` | Correct and complete |
| `shaky` | Partly right |
| `missing` | Wrong, or the key idea is absent |
| `dont_know` | The student says they don't know ("pata nahi") |
| `off_topic` | Answers something else. A wrong answer on the topic is `missing`, never `off_topic` |
| `unclear` | Probably misheard (recognition error) |

| Judgement | Engine move |
|---|---|
| `solid` / `shaky` on explain | Ask the apply question |
| `solid` / `shaky` on apply | Concept passes; move to the next sibling or finish |
| `missing` / `dont_know` | **Go back** to the first prerequisite not yet checked |
| Not heard clearly / `unclear` | **Read back** what was heard and ask again |
| `off_topic` | **Redirect** to the question |

- At most `MAX_RETRIES = 2` read-backs or redirects per question; after that it counts as missing.
- At most `MAX_ANSWERS = 18` answers per session; a viva also ends when the route runs out. The progress bar fills by answers and ends at min(18, 2 × the chapter's concepts).
- A strong student (solid on the root's explain and apply) finishes early. The prerequisites are assumed.

## Report

- **Stuck point**: the deepest `missing` concept, else the deepest `shaky` one.
- **Concept score**: from the per-concept results.
- **Own-words score**: from the judge's `words_score` (1–5) across answers.
- **Debrief**: code speaks the two scores and the stuck point; the model adds only a one-line revision tip. This stops the model from inventing scores.

## Adding a chapter

1. Add `content/<chapter>.json` with the same shape as `photosynthesis.json`.
2. Give every concept a `core`, an explain question and an apply question. Prerequisites must form a tree or DAG, with no cycles.
3. Add a scripted student path to `test/viva.test.js`.
