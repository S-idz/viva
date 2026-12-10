"""Judge eval over test/fixtures/judge-eval.json (the same 40 synthetic answers the Node eval uses).
Reports accuracy (verdict in the accepted set) and Cohen's kappa against the first accepted label,
plus how often the second opinion marked a verdict uncertain. Writes ai/eval/judge.md.

Usage: uv run python -m scripts.eval_judge [--pace 9] [--min-accuracy 0.85]
"""

import argparse
import asyncio
import json
from collections import Counter
from pathlib import Path

from app import judge_graph
from app.judge import Concept, JudgeRequest

ROOT = Path(__file__).resolve().parents[2]
# The chapter as it was when the answers were labelled (29 Nov). The live chapter's root "core" was made
# stricter on 30 Nov, so judging against it would grade old labels with a new answer key.
CHAPTER = json.loads((ROOT / "test" / "fixtures" / "judge-eval-chapter.json").read_text(encoding="utf-8"))
CASES = json.loads((ROOT / "test" / "fixtures" / "judge-eval.json").read_text(encoding="utf-8"))["cases"]
NODES = {n["id"]: n for n in CHAPTER["nodes"]}


def cohen_kappa(a: list[str], b: list[str]) -> float:
    n = len(a)
    po = sum(x == y for x, y in zip(a, b, strict=True)) / n
    ca, cb = Counter(a), Counter(b)
    pe = sum(ca[k] * cb[k] for k in set(a) | set(b)) / (n * n)
    return (po - pe) / (1 - pe) if pe < 1 else 1.0


async def main(pace: float, min_accuracy: float | None) -> None:
    gold, pred, ok, uncertain, failed = [], [], 0, 0, 0
    for i, c in enumerate(CASES):
        n = NODES[c["node"]]
        q = n["explain_q"] if c["phase"] == "explain" else n["apply_probe"]
        req = JudgeRequest(concept=Concept(id=n["id"], name=n["name"], core=n["core"]), phase=c["phase"], question=q, transcript=c["transcript"])
        out = await judge_graph.run(req)
        got = out["verdict"]["assessment"] if out["verdict"] else "none"
        failed += got == "none"
        uncertain += out["uncertain"]
        ok += got in c["expect"]
        gold.append(c["expect"][0])
        pred.append(c["expect"][0] if got in c["expect"] else got)  # any accepted label counts as agreement
        print(f"{i + 1:2}/{len(CASES)} {c['id']:32} expect={'/'.join(c['expect']):18} got={got}{' (uncertain)' if out['uncertain'] else ''}")
        if pace and i < len(CASES) - 1:
            await asyncio.sleep(pace)
    acc, kappa = ok / len(CASES), cohen_kappa(gold, pred)
    report = (
        f"# Judge eval ({len(CASES)} synthetic answers, labels by hand)\n\n"
        f"| Metric | Value |\n|---|---|\n"
        f"| Accuracy (verdict in accepted set) | {acc:.1%} |\n"
        f"| Cohen's kappa vs hand labels | {kappa:.2f} |\n"
        f"| Marked uncertain by second opinion | {uncertain} |\n"
        f"| No model verdict (keyword fallback in app) | {failed} |\n"
    )
    out_path = Path(__file__).resolve().parents[1] / "eval" / "judge.md"
    out_path.parent.mkdir(exist_ok=True)
    out_path.write_text(report, encoding="utf-8")
    print("\n" + report)
    if min_accuracy is not None and acc < min_accuracy:
        raise SystemExit(f"judge accuracy {acc:.1%} is below {min_accuracy:.0%}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--pace", type=float, default=9.0, help="seconds between cases (Groq free plan: 8k tokens/min)")
    p.add_argument("--min-accuracy", type=float, default=None)
    a = p.parse_args()
    asyncio.run(main(a.pace, a.min_accuracy))
