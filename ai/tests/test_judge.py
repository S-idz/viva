"""Offline tests: verdict parsing and validation, and the judge graph's routing, with model calls stubbed."""

import json

import pytest

from app import judge, judge_graph
from app.judge import Candidate, Concept, JudgeRequest
from scripts.eval_judge import cohen_kappa

USED_UP = Candidate(
    id="elec.circuit.current_used_up",
    concept="circuit",
    statement="Current gets used up in the bulb.",
    phrasings=["bulb current kha leta hai"],
)
ONE_WIRE = Candidate(
    id="elec.circuit.one_wire_enough", concept="circuit", statement="One wire is enough to light a bulb.", phrasings=["ek wire kaafi hai"]
)

REQ = JudgeRequest(
    concept=Concept(id="circuit", name="Electric circuit", core="Current is the same everywhere in a loop."),
    phase="explain",
    question="What happens to the current in a bulb?",
    transcript="bulb thoda current kha leta hai isliye wapas kam jaata hai",
    candidates=[USED_UP, ONE_WIRE],
)


def reply(assessment="solid", **kw) -> str:
    body = {
        "heard_clearly": True,
        "assessment": assessment,
        "words_score": 3,
        "evidence": "e",
        "misconception_id": "none",
        "evidence_quote": "",
        "missing_idea": "",
        "confidence": "high",
    }
    return json.dumps({**body, **kw})


# ---------- parsing ----------


def test_parse_fenced_json_and_clamps():
    j = judge.parse("```json\n" + reply(words_score=9) + "\n```")
    assert (j.assessment, j.words_score) == ("solid", 5)


def test_parse_rejects_bad_assessment_and_non_json():
    assert judge.parse(reply("great")) is None
    assert judge.parse("no json here") is None


def test_not_heard_forces_unclear_and_clears_diagnosis():
    j = judge.parse(reply(heard_clearly=False, misconception_id="novel", evidence_quote="x"))
    assert (j.heard_clearly, j.assessment, j.misconception_id, j.evidence_quote) == (False, "unclear", "none", "")


def test_dont_know_never_carries_a_misconception():
    j = judge.parse(reply("dont_know", misconception_id=USED_UP.id), REQ, [USED_UP])
    assert j.misconception_id == "none"


def test_valid_diagnosis_is_kept():
    j = judge.parse(reply("missing", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"), REQ, [USED_UP])
    assert (j.misconception_id, j.evidence_quote, j.confidence) == (USED_UP.id, "current kha leta hai", "high")


def test_id_not_offered_is_rejected():
    # ONE_WIRE exists in the bank but was not offered this turn: the model must not name it.
    j = judge.parse(reply("missing", misconception_id=ONE_WIRE.id, evidence_quote="current kha leta hai"), REQ, [USED_UP])
    assert (j.misconception_id, j.confidence) == ("none", "low")


def test_invented_quote_is_dropped_and_confidence_lowered():
    j = judge.parse(reply("missing", misconception_id=USED_UP.id, evidence_quote="the bulb eats electrons"), REQ, [USED_UP])
    assert j.evidence_quote == ""
    assert (j.misconception_id, j.confidence) == (USED_UP.id, "low")


def test_quote_matches_across_case_and_punctuation():
    j = judge.parse(reply("missing", misconception_id="novel", evidence_quote="Current kha leta hai!"), REQ, [])
    assert j.evidence_quote == "Current kha leta hai!"


def test_prompt_lists_only_offered_candidates():
    user = judge.build_user(REQ, [USED_UP])
    assert USED_UP.id in user and ONE_WIRE.id not in user


# ---------- graph ----------


@pytest.fixture
def two_judges(monkeypatch):
    monkeypatch.setattr(judge, "providers", lambda: [("groq", "a"), ("claude", "b")])
    calls = []

    def install(first: str, second: str):
        async def fake_ask(provider, model, user, timeout):
            calls.append(model)
            return first if model == "a" else second

        monkeypatch.setattr(judge, "ask", fake_ask)
        return calls

    return install


async def test_confident_solid_skips_second_opinion(two_judges):
    calls = two_judges(reply("solid"), reply("missing"))
    out = await judge_graph.run(REQ)
    assert out["verdict"]["assessment"] == "solid"
    assert calls == ["a"] and not out["uncertain"]


async def test_low_confidence_solid_gets_second_opinion(two_judges):
    calls = two_judges(reply("solid", confidence="low"), reply("solid"))
    out = await judge_graph.run(REQ)
    assert calls == ["a", "b"] and not out["uncertain"]


async def test_missing_confirmed_by_second_judge(two_judges):
    two_judges(reply("missing"), reply("missing"))
    out = await judge_graph.run(REQ)
    assert out["calls"] == 2 and not out["uncertain"]


async def test_assessment_split_marks_uncertain(two_judges):
    two_judges(reply("missing"), reply("solid"))
    out = await judge_graph.run(REQ)
    assert out["uncertain"] and out["reason"] == "assessment_split" and out["second"] == "solid"


async def test_misconception_split_marks_uncertain(two_judges):
    two_judges(
        reply("shaky", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"),
        reply("shaky", misconception_id=ONE_WIRE.id, evidence_quote="current kha leta hai"),
    )
    out = await judge_graph.run(REQ)
    assert out["uncertain"] and out["reason"] == "misconception_split"


async def test_same_misconception_is_not_uncertain(two_judges):
    two_judges(
        reply("shaky", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"),
        reply("missing", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"),
    )
    out = await judge_graph.run(REQ)
    assert out["uncertain"]  # shaky vs missing is still an assessment split
    two_judges(
        reply("shaky", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"),
        reply("shaky", misconception_id=USED_UP.id, evidence_quote="current kha leta hai"),
    )
    out = await judge_graph.run(REQ)
    assert not out["uncertain"] and out["verdict"]["misconception_id"] == USED_UP.id


async def test_shaky_vs_solid_is_not_uncertain(two_judges):
    two_judges(reply("shaky"), reply("solid"))
    assert not (await judge_graph.run(REQ))["uncertain"]


async def test_graph_reports_offered_candidates(two_judges):
    two_judges(reply("solid"), reply("solid"))
    out = await judge_graph.run(REQ)
    assert out["offered"][0] == USED_UP.id  # the transcript matches it best


async def test_unparseable_reply_degrades_to_none(two_judges):
    two_judges("not json", "not json")
    assert (await judge_graph.run(REQ))["verdict"] is None


async def test_no_providers_returns_none(monkeypatch):
    monkeypatch.setattr(judge, "providers", lambda: [])
    out = await judge_graph.run(REQ)
    assert out["verdict"] is None and out["source"] == "none"


async def test_provider_error_degrades(monkeypatch):
    monkeypatch.setattr(judge, "providers", lambda: [("groq", "a")])

    async def boom(*_):
        raise RuntimeError("429")

    monkeypatch.setattr(judge, "ask", boom)
    assert (await judge_graph.run(REQ))["verdict"] is None


def test_cohen_kappa():
    assert cohen_kappa(["a", "b", "a", "b"], ["a", "b", "a", "b"]) == 1.0
    assert cohen_kappa(["a", "a", "b", "b"], ["a", "b", "a", "b"]) == 0.0
