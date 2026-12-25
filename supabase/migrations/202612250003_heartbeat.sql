create table if not exists public.heartbeat_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('thinking_of_you', 'hug', 'good_morning', 'good_night')),
  created_at timestamptz not null default now(),
  constraint heartbeat_distinct_users check (sender_id <> receiver_id)
);

create index if not exists heartbeat_events_couple_recent_idx
  on public.heartbeat_events (couple_id, created_at desc);

alter table public.heartbeat_events enable row level security;
grant select on public.heartbeat_events to authenticated;

create policy "Active paired users can view heartbeat events"
  on public.heartbeat_events for select to authenticated
  using (
    exists (
      select 1 from public.couples c
      where c.id = heartbeat_events.couple_id
        and c.status = 'active'
        and auth.uid() in (c.user_one, c.user_two)
        and auth.uid() in (heartbeat_events.sender_id, heartbeat_events.receiver_id)
    )
  );

create or replace function public.send_heartbeat(event_kind text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
  recipient_id uuid;
  heartbeat_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if event_kind not in ('thinking_of_you', 'hug', 'good_morning', 'good_night') then
    raise exception 'Unsupported connection message';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  select c.* into active_couple
  from public.couples c
  where c.status = 'active' and current_user_id in (c.user_one, c.user_two)
  for update;
  if not found then raise exception 'Pair with someone before sending a connection message'; end if;
  recipient_id := case when current_user_id = active_couple.user_one then active_couple.user_two else active_couple.user_one end;
  insert into public.heartbeat_events (couple_id, sender_id, receiver_id, event_type)
  values (active_couple.id, current_user_id, recipient_id, event_kind)
  returning id into heartbeat_id;
  return heartbeat_id;
end;
$$;

revoke all on function public.send_heartbeat(text) from public;
grant execute on function public.send_heartbeat(text) to authenticated;
