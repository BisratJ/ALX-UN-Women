-- ALX x UN Women dashboard: shared weekly snapshots.
-- Public (anon): aggregate KPIs only. Signed-in users: learner rows. Admins: writes (via RPC only).

create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.admins enable row level security;   -- no policies: unreadable by API roles
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create table public.snapshots (
  id            uuid primary key default gen_random_uuid(),
  week_label    text not null check (char_length(btrim(week_label)) between 1 and 120),
  source        text not null default 'Upload',
  registered    jsonb not null,      -- {"cs": int, "da": int}
  kpis          jsonb not null,      -- {"combined": {...}, "cs": {...}, "da": {...}}
  learner_count int  not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  deleted_at    timestamptz
);
create unique index snapshots_label_uq on public.snapshots (lower(btrim(week_label))) where deleted_at is null;
create index snapshots_created_idx on public.snapshots (created_at desc) where deleted_at is null;

create table public.snapshot_data (
  snapshot_id uuid primary key references public.snapshots (id) on delete cascade,
  learners    jsonb not null check (jsonb_typeof(learners) = 'array')
);

create table public.app_state (
  id                    int primary key default 1 check (id = 1),
  published_snapshot_id uuid references public.snapshots (id) on delete set null,
  updated_at            timestamptz not null default now()
);
insert into public.app_state (id) values (1);

alter table public.snapshots     enable row level security;
alter table public.snapshot_data enable row level security;
alter table public.app_state     enable row level security;

revoke all on public.snapshots, public.snapshot_data, public.app_state from anon, authenticated;
-- created_by is deliberately not granted
grant select (id, week_label, source, registered, kpis, learner_count, created_at, updated_at)
  on public.snapshots to anon, authenticated;
grant select on public.snapshot_data to authenticated;
grant select on public.app_state to anon, authenticated;

create policy snapshots_read on public.snapshots     for select to anon, authenticated using (deleted_at is null);
-- deleted_at is not granted to API roles, so the policy checks it through a definer helper
create or replace function public.snapshot_is_live(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.snapshots where id = p_id and deleted_at is null);
$$;
revoke all on function public.snapshot_is_live(uuid) from public, anon;
grant execute on function public.snapshot_is_live(uuid) to authenticated;
create policy data_read      on public.snapshot_data for select to authenticated
  using (public.snapshot_is_live(snapshot_id));
create policy state_read     on public.app_state     for select to anon, authenticated using (true);

-- ---------------------------------------------------------------- RPCs (admin only)
create or replace function public.am_i_admin() returns boolean
language sql stable security definer set search_path = public as $$ select public.is_admin(); $$;

create or replace function public.publish_snapshot(
  p_label text, p_source text, p_registered jsonb, p_kpis jsonb, p_learners jsonb,
  p_publish boolean default true, p_created_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_label text := btrim(p_label);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_label is null or char_length(v_label) not between 1 and 120 then raise exception 'invalid label'; end if;
  if jsonb_typeof(p_learners) <> 'array' or jsonb_array_length(p_learners) > 5000 then raise exception 'invalid learners'; end if;
  if jsonb_typeof(p_registered) <> 'object' or jsonb_typeof(p_kpis) <> 'object' then raise exception 'invalid payload'; end if;

  select id into v_id from public.snapshots where lower(btrim(week_label)) = lower(v_label) and deleted_at is null;
  if v_id is null then
    insert into public.snapshots (week_label, source, registered, kpis, learner_count, created_at, updated_at)
    values (v_label, coalesce(p_source, 'Upload'), p_registered, p_kpis, jsonb_array_length(p_learners),
            coalesce(p_created_at, now()), coalesce(p_created_at, now()))
    returning id into v_id;
  else
    update public.snapshots set source = coalesce(p_source, source), registered = p_registered, kpis = p_kpis,
      learner_count = jsonb_array_length(p_learners), updated_at = now() where id = v_id;
  end if;
  insert into public.snapshot_data (snapshot_id, learners) values (v_id, p_learners)
    on conflict (snapshot_id) do update set learners = excluded.learners;
  if p_publish then
    update public.app_state set published_snapshot_id = v_id, updated_at = now() where id = 1;
  end if;
  return v_id;
end $$;

create or replace function public.rename_snapshot(p_id uuid, p_label text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(btrim(p_label)) not between 1 and 120 then raise exception 'invalid label'; end if;
  update public.snapshots set week_label = btrim(p_label), updated_at = now() where id = p_id and deleted_at is null;
end $$;

create or replace function public.set_published(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.snapshots where id = p_id and deleted_at is null) then raise exception 'not found'; end if;
  update public.app_state set published_snapshot_id = p_id, updated_at = now() where id = 1;
end $$;

-- Soft delete: the row is hidden and can be recovered by an owner with
--   update public.snapshots set deleted_at = null where id = '...';
create or replace function public.delete_snapshot(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_next uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.snapshots set deleted_at = now() where id = p_id and deleted_at is null;
  if (select published_snapshot_id from public.app_state where id = 1) = p_id then
    select id into v_next from public.snapshots where deleted_at is null order by created_at desc limit 1;
    update public.app_state set published_snapshot_id = v_next, updated_at = now() where id = 1;
  end if;
end $$;

revoke all on function public.is_admin(), public.am_i_admin(),
  public.publish_snapshot(text, text, jsonb, jsonb, jsonb, boolean, timestamptz),
  public.rename_snapshot(uuid, text), public.set_published(uuid), public.delete_snapshot(uuid) from public, anon;
grant execute on function public.am_i_admin(),
  public.publish_snapshot(text, text, jsonb, jsonb, jsonb, boolean, timestamptz),
  public.rename_snapshot(uuid, text), public.set_published(uuid), public.delete_snapshot(uuid) to authenticated;
