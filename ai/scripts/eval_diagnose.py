"""Misconception-diagnosis eval over test/fixtures/diagnose-eval.json (unseen synthetic answers).

Builds each request the way the Node server does (server/misconceptions.js: the concept's entries plus
its direct prerequisites'), runs the judge graph, and reports:

  retrieval recall   gold id among the candidates the judge was shown (no model call needed)
  top-1 named        judge named the gold id
  actionable         named the gold id with confidence, a verified quote, and no split: this is what
                     makes the examiner ask the probe, so it is the number that matters in the product
  false alarms       on correct answers (controls), an actionable named wrong idea
Writes ai/eval/diagnose.md.

Usage: uv run python -m scripts.eval_diagnose [--offline] [--pace 12] [--limit N]
"""

import argparse
import asyncio
import json
from pathlib import Path

from app import diagnose, judge_graph
from app.judge import NONE, NOVEL, Candidate, Concept, JudgeRequest

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "test" / "fixtures" / "diagnose-eval.json").read_text(encoding="utf-8"))
CHAPTER = json.loads((ROOT / "content" / f"{CASES['chapter']}.json").read_text(encoding="utf-8"))
BANK = json.loads((ROOT / "content" / "misconceptions" / f"{CASES['chapter']}.json").read_text(encoding="utf-8"))
NODES = {n["id"]: n for n in CHAPTER["nodes"]}


def pool(concept_id: str) -> list[Candidate]:
    """Same pool as Bank.pool() in server/misconceptions.js."""
    ids = [concept_id, *NODES[concept_id]["prereqs"]]
    return [
        Candidate(id=m["id"], concept=m["concept"], statement=m["statement"]["en"], phrasings=m["phrasings"][:8])
        for c in ids
        for m in BANK["items"]
        if m["concept"] == c
    ][:60]


def request(case: dict) -> JudgeRequest:
    n = NODES[case["concept"]]
    return JudgeRequest(
        concept=Concept(id=n["id"], name=n["name"], core=n["core"]),
        phase="explain",
        question=n["explain_q"],
        transcript=case["transcript"],
        candidates=pool(case["concept"]),
    )


def actionable(v: dict | None, uncertain: bool) -> bool:
    """Mirrors noteMisconception() in server/viva.js: would the examiner probe this?"""
    return bool(
        v
        and v["assessment"] in ("solid", "shaky", "missing")
        and v["confidence"] != "low"
        and not uncertain
        and v["misconception_id"] not in (NONE, NOVEL)
    )


def pct(a: int, b: int) -> str:
    return f"{a / b:.0%} ({a}/{b})" if b else "n/a"


async def main(offline: bool, pace: float, limit: int | None) -> None:
    cases = CASES["cases"][:limit] if limit else CASES["cases"]
    wrong = [c for c in cases if c["gold"] != NONE]
    controls = [c for c in cases if c["gold"] == NONE]

    recall = sum(c["gold"] in {x.id for x in diagnose.select_candidates(c["transcript"], c["concept"], pool(c["concept"]))} for c in wrong)
    rows = [f"| Retrieval recall (gold among candidates shown) | {pct(recall, len(wrong))} |"]

    if not offline:
        named = act = alarms = quoted = novel = failed = uncertain = 0
        misses = []
        for i, c in enumerate(cases):
            out = await judge_graph.run(request(c))
            v, unc = out["verdict"], out["uncertain"]
            failed += v is None
            uncertain += unc
            got = v["misconception_id"] if v else "-"
            if c["gold"] == NONE:
                alarms += actionable(v, unc)
            else:
                named += got == c["gold"]
                act += got == c["gold"] and actionable(v, unc)
                quoted += bool(v and v["evidence_quote"])
                novel += got == NOVEL
                if got != c["gold"]:
                    misses.append(f"| {c['id']} | {c['gold']} | {got} |")
            conf = v["confidence"] if v else "-"
            print(f"{i + 1:2}/{len(cases)} {c['id']:4} gold={c['gold']:42} got={got:42} conf={conf}{' UNCERTAIN' if unc else ''}")
            if pace and i < len(cases) - 1:
                await asyncio.sleep(pace)
        rows += [
            f"| Top-1: judge named the gold wrong idea | {pct(named, len(wrong))} |",
            f"| Actionable: named, confident, verified quote, no split (triggers the probe) | {pct(act, len(wrong))} |",
            f"| False alarms on correct answers (actionable wrong idea named) | {pct(alarms, len(controls))} |",
            f"| Evidence quote verified in transcript (wrong-idea cases) | {pct(quoted, len(wrong))} |",
            f"| Labelled 'novel' instead of the listed idea | {novel} |",
            f"| Turns marked uncertain (two judges split) | {uncertain} |",
            f"| No verdict (server falls back to its own judge) | {failed} |",
        ]
    report = (
        f"# Misconception diagnosis eval ({len(wrong)} wrong-idea answers, {len(controls)} correct controls)\n\n"
        "Synthetic answers worded differently from the bank, written by the bank's author: an upper bound until real "
        "student answers are labelled.\n\n| Metric | Value |\n|---|---|\n" + "\n".join(rows) + "\n"
    )
    if not offline and misses:
        report += "\n## Misses\n\n| Case | Gold | Judge |\n|---|---|---|\n" + "\n".join(misses) + "\n"
    out_path = Path(__file__).resolve().parents[1] / "eval" / ("diagnose-retrieval.md" if offline else "diagnose.md")
    out_path.parent.mkdir(exist_ok=True)
    out_path.write_text(report, encoding="utf-8")
    print("\n" + report)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--offline", action="store_true", help="retrieval only, no model calls")
    p.add_argument("--pace", type=float, default=12.0, help="seconds between cases (Groq free plan: 8k tokens/min)")
    p.add_argument("--limit", type=int, default=None)
    a = p.parse_args()
    asyncio.run(main(a.offline, a.pace, a.limit))
