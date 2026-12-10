"""Offline: turning a viva report into diagnosis rows."""

from app.insights import MAX_DIAGNOSES_PER_VIVA, diagnoses_from_report


def test_named_and_novel_rows():
    rows = diagnoses_from_report(
        {
            "misconceptions": [
                {"id": "elec.circuit.current_used_up", "concept": "circuit", "status": "confirmed", "quote": "kha leta hai"},
                {"id": "elec.res.thicker_more", "concept": "resistance", "status": "cleared"},
            ],
            "novel": [{"concept": "circuit", "quote": "battery mein bijli", "missing_idea": "closed loop"}],
        }
    )
    assert rows == [
        ("circuit", "elec.circuit.current_used_up", "confirmed", "kha leta hai"),
        ("resistance", "elec.res.thicker_more", "cleared", ""),
        ("circuit", "novel", "novel", "battery mein bijli"),
    ]


def test_malformed_entries_are_skipped_not_stored():
    report = {
        "misconceptions": ["x", {"id": 5, "concept": "c", "status": "confirmed"}, {"id": "a", "concept": "c", "status": "made-up"}, None],
        "novel": [{"concept": "c"}, {"quote": "q"}, 7],
    }
    assert diagnoses_from_report(report) == []
    assert diagnoses_from_report({}) == []
    assert diagnoses_from_report({"misconceptions": None, "novel": None}) == []


def test_duplicates_collapse_and_size_is_capped():
    dup = {"id": "a", "concept": "c", "status": "confirmed", "quote": "q"}
    assert len(diagnoses_from_report({"misconceptions": [dup, dup]})) == 1
    many = [{"id": f"m{i}", "concept": "c", "status": "suspected", "quote": ""} for i in range(50)]
    assert len(diagnoses_from_report({"misconceptions": many})) == MAX_DIAGNOSES_PER_VIVA


def test_long_text_is_truncated_to_column_limits():
    [row] = diagnoses_from_report({"misconceptions": [{"id": "x" * 200, "concept": "y" * 200, "status": "confirmed", "quote": "q" * 999}]})
    assert (len(row[0]), len(row[1]), len(row[3])) == (80, 80, 300)
