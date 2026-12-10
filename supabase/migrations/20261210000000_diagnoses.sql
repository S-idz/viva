-- Viva v3: named misconceptions per viva, teacher labels on them, and the class heatmap.
--
-- diagnoses          one row per wrong idea named in a viva, written in the same transaction as the viva.
--                    Normalised out of vivas.report so the heatmap is an indexed GROUP BY, not a JSON scan.
-- diagnosis_labels   a teacher's one-tap verdict on a diagnosis: the labelled data that later calibrates
--                    and trains our own judge (round3/plan-v3.md section 3).
-- class_heatmap()    per class and chapter: how many students hold each wrong idea. SECURITY INVOKER, so
--                    RLS applies and a teacher can only ever aggregate their own classes.

-- ---------- Tables ----------

create table public.diagnoses (
  id uuid primary key default gen_random_uuid(),
  viva_id uuid not null references public.vivas (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  chapter text not null,
  concept text not null check (char_length(concept) between 1 and 80),
  -- A bank id (e.g. elec.circuit.current_used_up), or 'novel' for a wrong idea the bank does not list.
  misconception_id text not null check (char_length(misconception_id) between 1 and 80),
  status text not null check (status in ('confirmed', 'suspected', 'cleared', 'novel')),
  quote text not null default '' check (char_length(quote) <= 300),
  created_at timestamptz not null default now(),
  unique (viva_id, misconception_id, quote)
);
create index diagnoses_class_chapter on public.diagnoses (class_id, chapter, misconception_id);
create index diagnoses_student on public.diagnoses (student_id, created_at desc);

create table public.diagnosis_labels (
  diagnosis_id uuid not null references public.diagnoses (id) on delete cascade,
  teacher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  verdict text not null check (verdict in ('agree', 'disagree')),
  note text not null default '' check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (diagnosis_id, teacher_id)
);

-- ---------- Helpers ----------

-- The class of the signed-in student. SECURITY DEFINER so policies don't recurse through students' RLS.
create function public.current_student_class() returns uuid
language sql stable security definer set search_path = '' as $$
  select class_id from public.students where auth_user_id = auth.uid()
$$;
revoke execute on function public.current_student_class() from anon;

-- ---------- Row Level Security ----------

alter table public.diagnoses enable row level security;
alter table public.diagnosis_labels enable row level security;

-- A student writes diagnoses only for their own viva, with their own student and class ids.
create policy diagnoses_self_insert on public.diagnoses for insert to authenticated
  with check (
    student_id = public.current_student_id()
    and class_id = public.current_student_class()
    and exists (select 1 from public.vivas v where v.id = viva_id and v.student_id = public.current_student_id())
  );
create policy diagnoses_self_read on public.diagnoses for select to authenticated
  using (student_id = public.current_student_id());
create policy diagnoses_teacher_read on public.diagnoses for select to authenticated
  using (public.teaches_class(class_id));

-- Labels: a teacher reads and writes only their own, and only on diagnoses from classes they teach.
create policy labels_teacher_all on public.diagnosis_labels for all to authenticated
  using (teacher_id = auth.uid())
  with check (
    public.is_teacher()
    and teacher_id = auth.uid()
    and exists (select 1 from public.diagnoses d where d.id = diagnosis_id and public.teaches_class(d.class_id))
  );

-- ---------- Heatmap ----------

create function public.class_heatmap(cid uuid, chapter_filter text)
returns table (
  misconception_id text,
  concept text,
  students_confirmed int,
  students_suspected int,
  students_cleared int,
  students_assessed int,
  agree int,
  disagree int
)
language sql stable security invoker set search_path = '' as $$
  with assessed as (
    -- Students in this class with at least one viva on this chapter: the heatmap's denominator.
    select count(distinct v.student_id)::int as n
    from public.vivas v
    join public.students s on s.id = v.student_id
    where s.class_id = cid and v.chapter = chapter_filter
  ),
  -- A student's latest status per wrong idea: a later viva that clears it supersedes an earlier one.
  latest as (
    select distinct on (d.student_id, d.misconception_id)
      d.student_id, d.misconception_id, d.concept, d.status
    from public.diagnoses d
    where d.class_id = cid and d.chapter = chapter_filter and d.misconception_id <> 'novel'
    order by d.student_id, d.misconception_id, d.created_at desc
  ),
  labels as (
    select d.misconception_id,
      count(*) filter (where l.verdict = 'agree')::int as agree,
      count(*) filter (where l.verdict = 'disagree')::int as disagree
    from public.diagnosis_labels l
    join public.diagnoses d on d.id = l.diagnosis_id
    where d.class_id = cid and d.chapter = chapter_filter
    group by d.misconception_id
  )
  select
    lt.misconception_id,
    min(lt.concept),
    (count(*) filter (where lt.status = 'confirmed'))::int,
    (count(*) filter (where lt.status = 'suspected'))::int,
    (count(*) filter (where lt.status = 'cleared'))::int,
    (select n from assessed),
    coalesce(max(lb.agree), 0),
    coalesce(max(lb.disagree), 0)
  from latest lt
  left join labels lb on lb.misconception_id = lt.misconception_id
  group by lt.misconception_id
  order by 3 desc, 4 desc, 1
$$;
revoke execute on function public.class_heatmap(uuid, text) from anon;
