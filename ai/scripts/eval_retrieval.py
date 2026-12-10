"""Retrieval eval: recall@1, recall@3 and MRR (by concept) for keyword-only, vector-only and hybrid search,
overall and per language. Writes ai/eval/retrieval.md.

Usage: uv run python -m scripts.eval_retrieval [--min-hybrid-recall3 0.8]
"""

import argparse
import asyncio
import json
from collections import defaultdict
from pathlib import Path

from app import db
from app.embed import embed
from app.retrieval import MODES, search

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "tests" / "fixtures" / "retrieval-eval.json").read_text(encoding="utf-8"))["cases"]


def concept_ranks(rows: list[dict]) -> list[str]:
    """Concepts in rank order, first occurrence only (several chunks belong to one concept)."""
    seen = []
    for r in rows:
        if r["concept"] not in seen:
            seen.append(r["concept"])
    return seen


async def main(min_recall3: float | None) -> None:
    vectors = []
    for i in range(0, len(CASES), 16):
        vectors += await embed([c["q"] for c in CASES[i : i + 16]])
    stats = defaultdict(lambda: defaultdict(list))  # mode -> lang -> [(hit1, hit3, rr)]
    async with db.admin() as conn:
        for case, vec in zip(CASES, vectors, strict=True):
            for mode in MODES:
                ranks = concept_ranks(await search(conn, case["q"], case["chapter"], k=10, mode=mode, vector=vec))
                pos = ranks.index(case["concept"]) + 1 if case["concept"] in ranks else 0
                row = (pos == 1, 0 < pos <= 3, 1 / pos if pos else 0.0)
                stats[mode][case["lang"]].append(row)
                stats[mode]["all"].append(row)
    await db.close()

    def fmt(rows):
        n = len(rows)
        return [sum(r[0] for r in rows) / n, sum(r[1] for r in rows) / n, sum(r[2] for r in rows) / n]

    langs = ["all", "en", "hi", "hinglish"]
    lines = [
        f"# Retrieval eval ({len(CASES)} questions: 20 English, 20 Hindi, 20 Hinglish; notes are English)",
        "",
        "Metric: is the right concept's note found? recall@1 / recall@3 / MRR. Embeddings: bge-m3.",
        "",
        "| Search | " + " | ".join(langs) + " |",
        "|---|" + "---|" * len(langs),
    ]
    for mode in MODES:
        cells = []
        for lang in langs:
            r1, r3, mrr = fmt(stats[mode][lang])
            cells.append(f"{r1:.2f} / {r3:.2f} / {mrr:.2f}")
        lines.append(f"| {mode} | " + " | ".join(cells) + " |")
    report = "\n".join(lines) + "\n"
    out = ROOT / "eval" / "retrieval.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text(report, encoding="utf-8")
    print(report)
    hybrid3 = fmt(stats["hybrid"]["all"])[1]
    if min_recall3 is not None and hybrid3 < min_recall3:
        raise SystemExit(f"hybrid recall@3 {hybrid3:.2f} is below the threshold {min_recall3}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--min-hybrid-recall3", type=float, default=None)
    asyncio.run(main(p.parse_args().min_hybrid_recall3))
