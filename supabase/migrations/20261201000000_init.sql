-- Viva v2 schema: teachers own classes, students join a class with a code + nickname + PIN,
-- vivas are saved per student, and concept notes are stored as chunks for hybrid search.
-- Row Level Security is on for every table: the database itself decides who can read what.

create extension if not exists vector with schema extensions;

-- ---------- Tables ----------

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  created_at timestamptz not null default now()
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 30),
  -- The anonymous Supabase user currently signed in as this student (changes when they switch device).
  auth_user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (class_id, nickname)
);

-- PIN hashes and lockout state live apart, with RLS on and no policies: only the server's
-- privileged connection can read them, never a signed-in user.
create table public.student_secrets (
  student_id uuid primary key references public.students (id) on delete cascade,
  pin_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz
);

create table public.vivas (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  chapter text not null,
  lang text not null check (lang in ('en', 'hi')),
  concept_score int not null check (concept_score between 0 and 10),
  words_score int not null check (words_score between 0 and 10),
  stuck_concept text,
  report jsonb not null,
  created_at timestamptz not null default now()
);
create index vivas_student on public.vivas (student_id, created_at desc);

-- Concept notes, one row per section (core idea, misconception, worked example).
-- bge-m3 gives 1024-dimension vectors; fts is generated so it can never drift from content.
create table public.chunks (
  id text primary key,
  chapter text not null,
  concept text not null,
  kind text not null check (kind in ('core', 'misconception', 'example')),
  lang text not null default 'en',
  content text not null,
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  embedding extensions.vector(1024) not null
);
create index chunks_fts on public.chunks using gin (fts);
create index chunks_embedding on public.chunks using hnsw (embedding extensions.vector_cosine_ops);
create index chunks_chapter on public.chunks (chapter, concept);

-- ---------- Helpers (security definer, so policies don't recurse through RLS) ----------

create function public.is_teacher() returns boolean
language sql stable as $$
  select auth.uid() is not null and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

create function public.current_student_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.students where auth_user_id = auth.uid()
$$;

create function public.teaches_class(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.classes where id = cid and teacher_id = auth.uid())
$$;

revoke execute on function public.current_student_id() from anon;
revoke execute on function public.teaches_class(uuid) from anon;

-- ---------- Row Level Security ----------

alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.student_secrets enable row level security;
alter table public.vivas enable row level security;
alter table public.chunks enable row level security;

-- Classes: a teacher (a signed-in, non-anonymous user) manages only their own classes.
create policy classes_teacher_all on public.classes for all to authenticated
  using (public.is_teacher() and teacher_id = auth.uid())
  with check (public.is_teacher() and teacher_id = auth.uid());

-- Students: a student sees their own row; a teacher sees students in their classes.
-- No insert/update policy: joining a class goes through the server, which checks the PIN.
create policy students_self_read on public.students for select to authenticated
  using (auth_user_id = auth.uid());
create policy students_teacher_read on public.students for select to authenticated
  using (public.teaches_class(class_id));

-- Vivas: a student reads and saves only their own; a teacher reads their classes' vivas.
create policy vivas_self_read on public.vivas for select to authenticated
  using (student_id = public.current_student_id());
create policy vivas_self_insert on public.vivas for insert to authenticated
  with check (student_id = public.current_student_id());
create policy vivas_teacher_read on public.vivas for select to authenticated
  using (exists (select 1 from public.students s where s.id = vivas.student_id and public.teaches_class(s.class_id)));

-- Chunks: our own published notes, readable by any signed-in user; written only by ingestion.
create policy chunks_read on public.chunks for select to authenticated using (true);

-- ---------- Hybrid search (Supabase's pattern: full text + vector, merged by Reciprocal Rank Fusion) ----------

create function public.hybrid_search(
  query_text text,
  query_embedding extensions.vector(1024),
  match_count int,
  chapter_filter text,
  full_text_weight float default 1,
  semantic_weight float default 1,
  rrf_k int default 50
)
returns table (id text, concept text, kind text, content text, score float, fts_rank int, semantic_rank int)
language sql stable security invoker set search_path = public, extensions as $$
  -- Any-word match (OR), ranked by ts_rank_cd: a student's question rarely contains every word of a note.
  with q as (
    select nullif(replace(plainto_tsquery('english', query_text)::text, ' & ', ' | '), '')::tsquery as tsq
  ),
  full_text as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q.tsq) desc) as rank_ix
    from public.chunks c, q
    where c.chapter = chapter_filter and q.tsq is not null and c.fts @@ q.tsq
    order by rank_ix
    limit least(match_count, 30) * 2
  ),
  semantic as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rank_ix
    from public.chunks c
    where c.chapter = chapter_filter
    order by rank_ix
    limit least(match_count, 30) * 2
  )
  select c.id, c.concept, c.kind, c.content,
    coalesce(1.0 / (rrf_k + ft.rank_ix), 0.0) * full_text_weight
      + coalesce(1.0 / (rrf_k + s.rank_ix), 0.0) * semantic_weight as score,
    ft.rank_ix::int, s.rank_ix::int
  from full_text ft
  full outer join semantic s on ft.id = s.id
  join public.chunks c on c.id = coalesce(ft.id, s.id)
  order by score desc
  limit least(match_count, 30)
$$;
