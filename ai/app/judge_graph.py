"""The judging step as a LangGraph state graph:

    retrieve ──> primary ──(confident solid / dont_know / unclear / off_topic)──> done
                    │
                    └─(shaky, missing, or low confidence)──> second_opinion ──> reconcile ──> done

retrieve   narrows the candidate misconceptions to the few the judge should see (app/diagnose.py).
primary    judges the answer and names the misconception, validated against what we offered.
second     an independent model, only where a wrong call would cost the student: a verdict that sends
           them down to easier concepts, or one the first judge itself was unsure of.
reconcile  if the judges split on whether the idea is missing, or name different wrong ideas, the turn
           is marked uncertain: the examiner asks a follow-up instead of scoring (abstain, don't guess).

If no model answers, `verdict` is None and the caller falls back to its own judge. Routing between nodes
is plain Python; the models only judge.
"""

import asyncio
import logging
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from . import diagnose, judge
from .config import settings

log = logging.getLogger("viva.judge")
SEVERITY = {"solid": 2, "shaky": 1, "missing": 0}


class JudgeState(TypedDict, total=False):
    request: judge.JudgeRequest
    offered: list[judge.Candidate]
    user: str
    verdict: judge.Judgement | None
    second: judge.Judgement | None
    source: str
    uncertain: bool
    reason: str
    calls: int


async def _ask(idx: int, state: JudgeState) -> judge.Judgement | None:
    pairs = judge.providers()
    if idx >= len(pairs):
        return None
    provider, model = pairs[idx]
    try:
        text = await judge.ask(provider, model, state["user"], settings().judge_timeout_s)
    except Exception as e:  # network, quota, timeout: degrade, never fail the turn
        log.warning("judge %s/%s failed: %s", provider, model, e)
        return None
    v = judge.parse(text, state["request"], state.get("offered", []))
    if v is None:
        log.warning("judge %s/%s returned an unparseable verdict", provider, model)
    return v


def retrieve(state: JudgeState) -> JudgeState:
    req = state["request"]
    offered = diagnose.select_candidates(req.transcript, req.concept.id, req.candidates)
    return {"offered": offered, "user": judge.build_user(req, offered)}


async def primary(state: JudgeState) -> JudgeState:
    v = await _ask(0, state)
    pairs = judge.providers()
    return {"verdict": v, "source": pairs[0][0] if v else "none", "calls": 1, "uncertain": False}


def needs_second_opinion(state: JudgeState) -> str:
    v = state.get("verdict")
    if not v or len(judge.providers()) < 2:
        return END
    if v.assessment in ("shaky", "missing") or (v.assessment == "solid" and v.confidence == "low"):
        return "second_opinion"
    return END


async def second_opinion(state: JudgeState) -> JudgeState:
    return {"second": await _ask(1, state), "calls": state["calls"] + 1}


def reconcile(state: JudgeState) -> JudgeState:
    a, b = state["verdict"], state.get("second")
    if b is None or b.assessment not in SEVERITY:
        return {}
    if a.assessment != b.assessment and "missing" in (a.assessment, b.assessment):
        # One judge says the idea is missing, the other doesn't: don't send the student down on a coin flip.
        return {"uncertain": True, "reason": "assessment_split"}
    named = {a.misconception_id, b.misconception_id} - {judge.NONE, judge.NOVEL}
    if len(named) == 2:
        # Both name a known wrong idea, but different ones: we don't know which to probe.
        return {"uncertain": True, "reason": "misconception_split"}
    return {}


def build():
    g = StateGraph(JudgeState)
    g.add_node("retrieve", retrieve)
    g.add_node("primary", primary)
    g.add_node("second_opinion", second_opinion)
    g.add_node("reconcile", reconcile)
    g.add_edge(START, "retrieve")
    g.add_edge("retrieve", "primary")
    g.add_conditional_edges("primary", needs_second_opinion, ["second_opinion", END])
    g.add_edge("second_opinion", "reconcile")
    g.add_edge("reconcile", END)
    return g.compile()


GRAPH = build()


async def run(req: judge.JudgeRequest) -> dict:
    budget = settings().judge_timeout_s * 2 + 1
    try:
        out = await asyncio.wait_for(GRAPH.ainvoke({"request": req}), timeout=budget)
    except TimeoutError:
        log.warning("judge graph exceeded its %.1fs budget", budget)
        out = {"verdict": None, "source": "none", "calls": 0, "uncertain": False}
    v = out.get("verdict")
    return {
        "verdict": v.model_dump() if v else None,
        "source": out.get("source", "none"),
        "uncertain": bool(out.get("uncertain")),
        "reason": out.get("reason"),
        "second": out["second"].assessment if out.get("second") else None,
        "offered": [c.id for c in out.get("offered", [])],
        "calls": out.get("calls", 0),
    }
