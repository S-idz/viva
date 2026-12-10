"""The judging step as a LangGraph state graph:

    primary ──(solid / dont_know / unclear / off_topic)──> done
       │
       └─(shaky or missing: these send the student down to easier concepts)──> second_opinion ──> reconcile

A wrong "missing" costs the student the most, so only those verdicts get an independent second judge.
If the two disagree, the verdict is marked uncertain and the examiner asks a follow-up instead of
scoring. If no model answers, `verdict` is None and the caller falls back to its keyword judge.
Routing between nodes is plain Python; the models only judge.
"""

import asyncio
import logging
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from . import judge
from .config import settings

log = logging.getLogger("viva.judge")
SEVERITY = {"solid": 2, "shaky": 1, "missing": 0}


class JudgeState(TypedDict, total=False):
    request: judge.JudgeRequest
    user: str
    verdict: judge.Judgement | None
    second: judge.Judgement | None
    source: str
    uncertain: bool
    calls: int


async def _ask(idx: int, state: JudgeState) -> judge.Judgement | None:
    pairs = judge.providers()
    if idx >= len(pairs):
        return None
    provider, model = pairs[idx]
    try:
        return await judge.ask(provider, model, state["user"], settings().judge_timeout_s)
    except Exception as e:  # network, quota, timeout: degrade, never fail the turn
        log.warning("judge %s/%s failed: %s", provider, model, e)
        return None


async def primary(state: JudgeState) -> JudgeState:
    user = judge.build_user(state["request"])
    v = await _ask(0, {**state, "user": user})
    pairs = judge.providers()
    return {"user": user, "verdict": v, "source": pairs[0][0] if v else "none", "calls": 1, "uncertain": False}


def needs_second_opinion(state: JudgeState) -> str:
    v = state.get("verdict")
    if v and v.assessment in ("shaky", "missing") and len(judge.providers()) > 1:
        return "second_opinion"
    return END


async def second_opinion(state: JudgeState) -> JudgeState:
    return {"second": await _ask(1, state), "calls": state["calls"] + 1}


def reconcile(state: JudgeState) -> JudgeState:
    a, b = state["verdict"], state.get("second")
    if b is None or b.assessment not in SEVERITY:
        return {}
    if abs(SEVERITY[a.assessment] - SEVERITY[b.assessment]) >= 1 and "missing" in (a.assessment, b.assessment):
        # One judge says the idea is missing, the other doesn't: don't send the student down on a coin flip.
        return {"uncertain": True}
    return {}


def build():
    g = StateGraph(JudgeState)
    g.add_node("primary", primary)
    g.add_node("second_opinion", second_opinion)
    g.add_node("reconcile", reconcile)
    g.add_edge(START, "primary")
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
        out = {"verdict": None, "source": "none", "calls": 0, "uncertain": False}
    v = out.get("verdict")
    return {
        "verdict": v.model_dump() if v else None,
        "source": out.get("source", "none"),
        "uncertain": bool(out.get("uncertain")),
        "second": out["second"].assessment if out.get("second") else None,
        "calls": out.get("calls", 0),
    }
