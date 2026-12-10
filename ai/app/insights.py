"""Teacher insights: what a class gets wrong, and the teacher's verdict on each diagnosis.

Every query runs through db.as_user(), so Row Level Security decides what a caller can see or write:
a teacher only their own classes, a student only their own vivas. This module adds no access checks of
its own beyond "is this a teacher", which turns a confusing empty result into a clear 403.
"""

from typing import Any, Literal

from fastapi import HTTPException
from psycopg import errors

from . import auth, db

MAX_DIAGNOSES_PER_VIVA = 20
NOVEL = "novel"


def diagnoses_from_report(report: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    """(concept, misconception_id, status, quote) rows from a viva report. Pure, so it is unit-tested.

    The report comes from our own server, but it is still validated here: it crosses a process boundary
    and ends up in the teacher's view, so malformed entries are skipped, never stored.
    """
    rows: list[tuple[str, str, str, str]] = []
    for m in report.get("misconceptions") or []:
        if not isinstance(m, dict):
            continue
        mid, concept, status = m.get("id"), m.get("concept"), m.get("status")
        if isinstance(mid, str) and isinstance(concept, str) and status in ("confirmed", "suspected", "cleared"):
            rows.append((concept[:80], mid[:80], status, str(m.get("quote") or "")[:300]))
    for n in report.get("novel") or []:
        if isinstance(n, dict) and isinstance(n.get("concept"), str) and n.get("quote"):
            rows.append((n["concept"][:80], NOVEL, NOVEL, str(n["quote"])[:300]))
    seen, unique = set(), []
    for r in rows:  # the table is unique on (viva, id, quote): dedupe instead of failing the save
        if (r[1], r[3]) not in seen:
            seen.add((r[1], r[3]))
            unique.append(r)
    return unique[:MAX_DIAGNOSES_PER_VIVA]


async def save_diagnoses(conn, viva_id: str, chapter: str, report: dict[str, Any]) -> int:
    """Insert a viva's diagnoses on the caller's connection, inside the viva's own transaction."""
    rows = diagnoses_from_report(report)
    if not rows:
        return 0
    async with conn.cursor() as cur:
        await cur.executemany(
            "insert into public.diagnoses (viva_id, student_id, class_id, chapter, concept, misconception_id, status, quote) "
            "values (%s, public.current_student_id(), public.current_student_class(), %s, %s, %s, %s, %s)",
            [(viva_id, chapter, *r) for r in rows],
        )
    return len(rows)


def _require_teacher(claims: dict) -> None:
    if not auth.is_teacher(claims):
        raise HTTPException(403, "teachers only")


async def heatmap(claims: dict, class_id: str, chapter: str) -> dict[str, Any]:
    _require_teacher(claims)
    async with db.as_user(claims) as conn:
        cls = await (await conn.execute("select id, name from public.classes where id = %s", (class_id,))).fetchone()
        if not cls:  # not theirs, or does not exist: RLS hides it either way
            raise HTTPException(404, "class not found")
        rows = await (await conn.execute("select * from public.class_heatmap(%s, %s)", (class_id, chapter))).fetchall()
        novel = await (
            await conn.execute(
                "select count(*)::int as n from public.diagnoses where class_id = %s and chapter = %s and misconception_id = 'novel'",
                (class_id, chapter),
            )
        ).fetchone()
    assessed = rows[0]["students_assessed"] if rows else await _assessed(claims, class_id, chapter)
    return {
        "class": {"id": str(cls["id"]), "name": cls["name"]},
        "chapter": chapter,
        "students_assessed": assessed,
        "novel": novel["n"],
        "rows": [{k: v for k, v in r.items() if k != "students_assessed"} for r in rows],
    }


async def _assessed(claims: dict, class_id: str, chapter: str) -> int:
    async with db.as_user(claims) as conn:
        r = await (
            await conn.execute(
                "select count(distinct v.student_id)::int as n from public.vivas v "
                "join public.students s on s.id = v.student_id where s.class_id = %s and v.chapter = %s",
                (class_id, chapter),
            )
        ).fetchone()
    return r["n"]


async def list_diagnoses(claims: dict, class_id: str, chapter: str, misconception_id: str | None, limit: int = 200) -> list[dict]:
    """The evidence behind a heatmap cell: who said what, and the teacher's own label if any."""
    _require_teacher(claims)
    async with db.as_user(claims) as conn:
        rows = await (
            await conn.execute(
                "select d.id, s.nickname, d.concept, d.misconception_id, d.status, d.quote, d.created_at, "
                "l.verdict as label "
                "from public.diagnoses d join public.students s on s.id = d.student_id "
                "left join public.diagnosis_labels l on l.diagnosis_id = d.id and l.teacher_id = auth.uid() "
                "where d.class_id = %s and d.chapter = %s and (%s::text is null or d.misconception_id = %s) "
                "order by d.created_at desc limit %s",
                (class_id, chapter, misconception_id, misconception_id, limit),
            )
        ).fetchall()
    return [{**r, "id": str(r["id"])} for r in rows]


async def label(claims: dict, diagnosis_id: str, verdict: Literal["agree", "disagree"], note: str) -> dict:
    """Upsert the teacher's verdict. RLS refuses diagnoses outside their classes: reported as 404."""
    _require_teacher(claims)
    try:
        async with db.as_user(claims) as conn:
            row = await (
                await conn.execute(
                    "insert into public.diagnosis_labels (diagnosis_id, verdict, note) values (%s, %s, %s) "
                    "on conflict (diagnosis_id, teacher_id) do update set verdict = excluded.verdict, note = excluded.note, "
                    "updated_at = now() returning diagnosis_id, verdict",
                    (diagnosis_id, verdict, note),
                )
            ).fetchone()
    except (errors.InsufficientPrivilege, errors.ForeignKeyViolation, errors.InvalidTextRepresentation) as e:
        raise HTTPException(404, "diagnosis not found") from e
    return {"id": str(row["diagnosis_id"]), "verdict": row["verdict"]}
