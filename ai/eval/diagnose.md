# Misconception diagnosis eval (35 wrong-idea answers, 8 correct controls)

Synthetic answers worded differently from the bank, written by the bank's author: an upper bound until real student answers are labelled.

| Metric | Value |
|---|---|
| Retrieval recall (gold among candidates shown) | 100% (35/35) |
| Top-1: judge named the gold wrong idea | 89% (31/35) |
| Actionable: named, confident, verified quote, no split (triggers the probe) | 71% (25/35) |
| False alarms on correct answers (actionable wrong idea named) | 12% (1/8) |
| Evidence quote verified in transcript (wrong-idea cases) | 77% (27/35) |
| Labelled 'novel' instead of the listed idea | 0 |
| Turns marked uncertain (two judges split) | 3 |
| No verdict (server falls back to its own judge) | 2 |

## Misses

| Case | Gold | Judge |
|---|---|---|
| c19 | elec.ohm.graph_slope | none |
| c29 | elec.sp.parallel_dims | - |
| c34 | elec.heat.fuse_high_melting | none |
| c35 | elec.heat.all_heat_wasted | - |
