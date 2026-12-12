# Roadmap

## Done

- **0.1.0 (30 Nov 2026):** spoken viva in English and Hindi, prerequisite descent to the stuck point, two scores, spoken debrief, demo mode without keys. Photosynthesis and Electricity.
- **0.2.0 (10 Dec 2026):** misconception diagnosis for Electricity, teacher heatmap with one-tap labels, accounts with Row Level Security, grounded lessons, evals for judge, retrieval and diagnosis. See the [changelog](../../CHANGELOG.md).
- **Unreleased (12 Dec 2026, `stage-ui`):** 9 live chapters and topics of NCERT Class 10 Science (79 concepts, English and Hindi), voice input that sends on a pause, a noise filter, an English screen with an English or Hindi examiner voice.

## Next

- [ ] Unaided tests with 3–5 real Class 9–10 students, with parental consent
- [ ] Teacher verification of the 35 Electricity misconceptions (all `draft` today)
- [ ] Larger judge eval: 200+ answers, two human labellers, judge-vs-human and human-vs-human agreement
- [ ] Language fairness eval: the same 40 answers in English, Hindi and Hinglish; report the score gap
- [ ] Misconception bank for Photosynthesis
- [ ] Phone latency, mic release to first audio, p50 and p90 on real 4G
- [ ] Streaming voice: speak the first sentence while the rest is generated
- [ ] Topic allowlist and safety check on input and output
- [ ] Per-concept mastery tracking (Bayesian knowledge tracing) to pick "revise next"
- [ ] Move Node sessions from SQLite to Supabase Postgres, so one store keeps all data

## Our own judge model

We train only once there is real data to train on.

| Stage | Trigger | Step |
|---|---|---|
| 0 (now) | No real labels | Prompted judge plus misconception retrieval. Teacher agree/disagree taps collect labels. |
| 1 | ~500 teacher-verified labels | Set confidence thresholds on real data. Trial a small fine-tuned model; ship only if it matches the large judge on held-out real answers. |
| 2 | ~5,000 labels | Distil the judge into the small model for lower cost and latency; fit knowledge-tracing parameters from data. |
| 3 | 10,000+ responses | Calibrate question difficulty and choose questions adaptively. |

## Later

- Parent consent flow under India's DPDP rules
- A second certified language (Bengali or Marathi), checked with student numbers
- WhatsApp voice-note channel and a weekly digest for teachers
- More subjects: maths word problems, social science
