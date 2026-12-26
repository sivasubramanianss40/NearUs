-- NearUs Meet-up tracking (long-distance "Last met" counter + rotating QR confirmation).
-- Couple-scoped RLS with transactional confirm_meetup / end_meetup RPCs.

create table if not exists public.meetups (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  gap_days integer not null default 0 check (gap_days >= 0),
  confirmed_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists meetups_couple_recent_idx
  on public.meetups (couple_id, started_at desc);

alter table public.meetups enable row level security;
grant select on public.meetups to authenticated;

drop policy if exists "Active couple members can view meetups" on public.meetups;
create policy "Active couple members can view meetups"
  on public.meetups for select to authenticated
  using (
    exists (
      select 1 from public.couples c
      where c.id = meetups.couple_id
        and c.status = 'active'
        and auth.uid() in (c.user_one, c.user_two)
    )
  );

create or replace function public.confirm_meetup(prev_gap_days integer default 0)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
  new_id uuid;
  safe_gap integer := greatest(0, coalesce(prev_gap_days, 0));
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select c.* into active_couple
  from public.couples c
  where c.status = 'active' and current_user_id in (c.user_one, c.user_two)
  for update;
  if not found then raise exception 'Active pairing required'; end if;

  -- Close any prior open meetup row cleanly before starting the new one.
  update public.meetups
  set ended_at = now()
  where couple_id = active_couple.id and ended_at is null;

  insert into public.meetups (couple_id, started_at, gap_days, confirmed_by)
  values (active_couple.id, now(), safe_gap, current_user_id)
  returning id into new_id;

  return new_id;
end;
$$;
revoke all on function public.confirm_meetup(integer) from public;
grant execute on function public.confirm_meetup(integer) to authenticated;

create or replace function public.end_meetup()
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select c.* into active_couple
  from public.couples c
  where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  if not found then raise exception 'Active pairing required'; end if;

  update public.meetups
  set ended_at = now()
  where couple_id = active_couple.id and ended_at is null;
end;
$$;
revoke all on function public.end_meetup() from public;
grant execute on function public.end_meetup() to authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'meetups'
    ) then
      alter publication supabase_realtime add table public.meetups;
    end if;
  end if;
end $$;
