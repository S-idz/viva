"""Offline tests: verdict parsing and the judge graph's routing, with the model calls stubbed."""

import pytest

from app import judge, judge_graph
from app.judge import Concept, JudgeRequest
from scripts.eval_judge import cohen_kappa

REQ = JudgeRequest(
    concept=Concept(id="diffusion", name="Diffusion", core="Molecules move from higher to lower concentration."),
    phase="explain",
    question="What is diffusion?",
    transcript="gas zyada se kam ki taraf jaati hai",
)


def verdict(assessment, **kw):
    return judge.Judgement(heard_clearly=True, assessment=assessment, words_score=3, evidence="e", ack="Theek hai.", **kw)


def test_parse_fenced_json_and_clamps():
    j = judge.parse('```json\n{"heard_clearly": true, "assessment": "solid", "words_score": 9, "evidence": "x", "ack": "Bahut badhiya!", "readback_say": "hm"}\n```')
    assert j.assessment == "solid"
    assert j.words_score == 5
    assert j.ack == "Theek hai."  # praise is never spoken
    assert j.readback_say == ""


def test_parse_rejects_bad_assessment_and_non_json():
    assert judge.parse('{"heard_clearly": true, "assessment": "great", "words_score": 3, "evidence": "", "ack": "", "readback_say": ""}') is None
    assert judge.parse("no json here") is None


def test_not_heard_forces_unclear():
    j = judge.parse('{"heard_clearly": false, "assessment": "solid", "words_score": 3, "evidence": "", "ack": "", "readback_say": "Phir bolo"}')
    assert (j.heard_clearly, j.assessment) == (False, "unclear")


@pytest.fixture
def two_judges(monkeypatch):
    monkeypatch.setattr(judge, "providers", lambda: [("groq", "a"), ("claude", "b")])
    calls = []

    def install(first, second):
        async def fake_ask(provider, model, user, timeout):
            calls.append(model)
            return first if model == "a" else second
        monkeypatch.setattr(judge, "ask", fake_ask)
        return calls
    return install


async def test_solid_skips_second_opinion(two_judges):
    calls = two_judges(verdict("solid"), verdict("missing"))
    out = await judge_graph.run(REQ)
    assert out["verdict"]["assessment"] == "solid"
    assert calls == ["a"] and not out["uncertain"]


async def test_missing_confirmed_by_second_judge(two_judges):
    two_judges(verdict("missing"), verdict("missing"))
    out = await judge_graph.run(REQ)
    assert out["calls"] == 2 and not out["uncertain"]


async def test_disagreement_marks_uncertain(two_judges):
    two_judges(verdict("missing"), verdict("solid"))
    out = await judge_graph.run(REQ)
    assert out["uncertain"] and out["second"] == "solid"


async def test_shaky_vs_solid_is_not_uncertain(two_judges):
    two_judges(verdict("shaky"), verdict("solid"))
    assert not (await judge_graph.run(REQ))["uncertain"]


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
