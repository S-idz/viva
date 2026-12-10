"""Candidate retrieval and the quote check, against the real Electricity bank."""

import json
from pathlib import Path

from app import diagnose
from app.judge import Candidate

BANK = json.loads((Path(__file__).resolve().parents[2] / "content" / "misconceptions" / "electricity.json").read_text(encoding="utf-8"))
POOL = [Candidate(id=m["id"], concept=m["concept"], statement=m["statement"]["en"], phrasings=m["phrasings"]) for m in BANK["items"]]


def test_tokens_drop_stopwords_and_keep_devanagari():
    assert diagnose.tokens("Bulb ka current HAI used up!") == ["bulb", "current", "used", "up"]
    assert "धारा" in diagnose.tokens("बल्ब में धारा खर्च हो जाती है")


def test_bm25_ranks_overlap_first_and_handles_empty():
    s = diagnose.bm25_scores("thick wire resistance", ["thick wire more resistance", "bulb glows"])
    assert s[0] > s[1] == 0
    assert diagnose.bm25_scores("", ["x"]) == [0.0]
    assert diagnose.bm25_scores("x", []) == []


def test_current_concept_candidates_are_always_kept():
    got = diagnose.select_candidates("pata nahi", "circuit", POOL)
    assert [c.concept for c in got] == ["circuit"] * 5  # no overlap with prerequisites: none added


def test_hinglish_answer_ranks_the_right_misconception_first():
    got = diagnose.select_candidates("bulb current kha leta hai to wapas kam aata hai", "circuit", POOL)
    assert got[0].id == "elec.circuit.current_used_up"


def test_prerequisite_misconception_is_pulled_in_by_overlap():
    got = diagnose.select_candidates("mota wire zyada resistance deta hai isliye current kam", "circuit", POOL)
    assert "elec.res.thicker_more" in [c.id for c in got]
    assert len(got) <= diagnose.MAX_CANDIDATES


def test_each_entry_is_reachable_by_its_own_phrasing():
    """Sanity check, not an accuracy claim (the phrasing is in the index): each entry's Hinglish phrasing,
    asked under its concept, ranks that entry in the top 3. Real accuracy is measured on unseen answers
    by scripts/eval_diagnose.py."""
    misses = []
    for m in BANK["items"]:
        top3 = [c.id for c in diagnose.select_candidates(m["phrasings"][1], m["concept"], POOL)[:3]]
        if m["id"] not in top3:
            misses.append(m["id"])
    assert len(misses) <= 3, misses


def test_quote_check():
    t = "Bulb thoda current kha leta hai, isliye wapas kam jaata hai."
    assert diagnose.quote_in_transcript("current kha leta hai", t)
    assert diagnose.quote_in_transcript("CURRENT kha leta hai.", t)
    assert not diagnose.quote_in_transcript("current kha", "currentkha")
    assert not diagnose.quote_in_transcript("bulb eats current", t)
    assert not diagnose.quote_in_transcript("", t)


def test_elided_quote_needs_every_fragment_in_order():
    t = "Battery se current nikalta hai, bulb usme se kuch le leta hai, aur bacha hua current wapas jaata hai."
    assert diagnose.quote_in_transcript("bulb usme se kuch le leta hai ... bacha hua current wapas jaata hai", t)
    assert diagnose.quote_in_transcript("bulb usme se…bacha hua current", t)
    assert not diagnose.quote_in_transcript("bacha hua current ... bulb usme se", t), "out of order"
    assert not diagnose.quote_in_transcript("bulb usme se ... current gets eaten", t), "one fragment invented"
    assert not diagnose.quote_in_transcript("bulb ... current", t), "one-word fragments prove nothing"
    assert not diagnose.quote_in_transcript("...", t)


def test_hindi_full_stop_is_punctuation_not_part_of_a_word():
    assert diagnose.tokens("धारा खर्च होती है।") == diagnose.tokens("धारा खर्च होती है")
    assert diagnose.quote_in_transcript("धारा खर्च होती है", "बल्ब में धारा खर्च होती है। फिर कम आती है॥")
