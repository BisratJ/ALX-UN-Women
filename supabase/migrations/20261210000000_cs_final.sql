-- Cybersecurity is finished: its final learner list is stored once and never changes.
-- Readable by signed-in users only (same rule as snapshot_data). Loaded by the project owner in the SQL Editor.
create table if not exists public.cs_final (
  id         int primary key default 1 check (id = 1),
  learners   jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.cs_final enable row level security;
revoke all on public.cs_final from anon, authenticated;
grant select on public.cs_final to authenticated;
drop policy if exists cs_final_read on public.cs_final;
create policy cs_final_read on public.cs_final for select to authenticated using (true);
