"""Misconception diagnosis support: candidate retrieval and evidence checks. Pure functions, no I/O.

The Node app owns the content (content/misconceptions/*.json) and sends a candidate pool with each
answer: the current concept's misconceptions plus those of its prerequisites. This module narrows that
pool to the few the judge model should see (retrieve, then let the model choose), and checks that the
model's evidence quote really is in what the student said.

Retrieval is BM25 over each candidate's statement and sample phrasings. It runs in-process in well
under a millisecond for a pool of ~40, needs no embedding service, and is deterministic, so it is
testable. Its known gap: a Devanagari answer shares no tokens with a Latin-script phrasing. That is
why the current concept's own candidates are always included, ranked but never dropped.
"""

import math
import re
import unicodedata
from collections import Counter
from collections.abc import Sequence
from typing import Protocol, TypeVar

# Devanagari letters and vowel signs, without the danda punctuation marks U+0964 and U+0965.
_DEVA = "\u0900-\u0963\u0966-\u097f"
# Latin words, digits, or Devanagari runs.
_TOKEN = re.compile(rf"[a-z0-9]+|[{_DEVA}]+")
_PUNCT = re.compile(rf"[^a-z0-9_{_DEVA}]+")
# Function words in English and romanised Hindi that carry no signal for which wrong idea is meant.
_STOP = frozenset(
    "a an the is are was were be to of in on at for and or it its this that so as by with from then than "  # noqa: SIM905
    "i you we they he she do does did not no yes if what why how which there here have has had will would "
    "hai hain ho tha thi ka ki ke ko se mein me par aur ya bhi hi jo ek yeh ye woh wo isliye kyunki "
    "kya nahi na toh bas jaise waise kar karta karte hota hoti hote".split()
)
_K1, _B = 1.2, 0.75
MAX_CANDIDATES = 8
EXTRA_FROM_PREREQS = 3


class CandidateLike(Protocol):
    id: str
    concept: str
    statement: str
    phrasings: list[str]


C = TypeVar("C", bound=CandidateLike)


def normalise(text: str) -> str:
    """Casefold, unify Unicode forms, and turn punctuation into spaces. Used for tokens and quotes."""
    text = unicodedata.normalize("NFC", text or "").casefold()
    return " ".join(_PUNCT.sub(" ", text).split())


def tokens(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(normalise(text)) if t not in _STOP and len(t) > 1]


def bm25_scores(query: str, docs: Sequence[str]) -> list[float]:
    """Okapi BM25 score of `query` against each doc. Returns zeros for an empty pool or query."""
    q = tokens(query)
    toks = [tokens(d) for d in docs]
    if not q or not toks:
        return [0.0] * len(docs)
    n = len(toks)
    avg = sum(map(len, toks)) / n or 1.0
    df = Counter(t for doc in toks for t in set(doc))
    scores = []
    for doc in toks:
        tf = Counter(doc)
        s = 0.0
        for t in set(q):
            if not tf[t]:
                continue
            idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * tf[t] * (_K1 + 1) / (tf[t] + _K1 * (1 - _B + _B * len(doc) / avg))
        scores.append(s)
    return scores


def select_candidates(transcript: str, concept_id: str, pool: Sequence[C]) -> list[C]:
    """The candidates the judge sees: every one of the current concept's (ranked by relevance), then
    the best-matching few from prerequisite concepts that share at least one meaningful word."""
    if not pool:
        return []
    scores = bm25_scores(transcript, [f"{c.statement} {' '.join(c.phrasings)}" for c in pool])
    ranked = sorted(zip(scores, range(len(pool)), pool, strict=True), key=lambda x: (-x[0], x[1]))
    own = [c for _, _, c in ranked if c.concept == concept_id]
    others = [c for s, _, c in ranked if c.concept != concept_id and s > 0][:EXTRA_FROM_PREREQS]
    return (own + others)[:MAX_CANDIDATES]


_ELLIPSIS = re.compile(r"\.{3,}|…")
MIN_FRAGMENT_WORDS = 2


def quote_in_transcript(quote: str, transcript: str) -> bool:
    """True if the quote appears word-for-word in the transcript, after normalisation. A quote elided
    with "..." passes only if every fragment has 2+ words and the fragments appear in order. A model
    that paraphrases or invents any part of a quote fails, and its quote is dropped."""
    fragments = [normalise(f) for f in _ELLIPSIS.split(quote or "")]
    fragments = [f for f in fragments if f]
    if not fragments or (len(fragments) > 1 and any(len(f.split()) < MIN_FRAGMENT_WORDS for f in fragments)):
        return False
    hay, pos = f" {normalise(transcript)} ", 0
    for f in fragments:
        i = hay.find(f" {f} ", pos)
        if i < 0:
            return False
        pos = i + len(f) + 1
    return True
