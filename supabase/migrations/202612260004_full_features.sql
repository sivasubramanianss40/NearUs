-- NearUs full-feature schema expansion:
-- 1. Battery & network telemetry on location_updates + background_location_enabled on permissions.
-- 2. Private avatars Storage bucket with couple-scoped read & owner-folder write/delete.
-- 3. Call signaling table (call_sessions) with RLS + transactional RPCs.
-- 4. Push delivery retry & receipt tracking columns on notification_deliveries.
-- 5. Security/audit event log table (security_events) + sanitized pairing history RPC.
-- 6. Safe Realtime publication registration.

-- 1. Permissions & telemetry
alter table public.permissions
  add column if not exists background_location_enabled boolean not null default false;

alter table public.location_updates
  add column if not exists battery_level double precision check (battery_level is null or (battery_level >= 0 and battery_level <= 1)),
  add column if not exists battery_charging boolean,
  add column if not exists network_type text check (network_type is null or char_length(network_type) <= 32),
  add column if not exists network_connected boolean;

drop function if exists public.set_sharing_preferences(boolean, boolean, boolean, boolean);
create or replace function public.set_sharing_preferences(
  enable_location boolean,
  enable_emergency_location boolean,
  allow_emergency_audio boolean default false,
  allow_emergency_video boolean default false,
  enable_background_location boolean default false
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  partner_user_id uuid;
  effective_location boolean := coalesce(enable_location, false);
  effective_background boolean := coalesce(enable_location, false) and coalesce(enable_background_location, false);
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  select case when c.user_one = current_user_id then c.user_two else c.user_one end
    into partner_user_id from public.couples c
    where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  if partner_user_id is null then raise exception 'An active pairing is required'; end if;
  insert into public.permissions (
    user_id, partner_id, location_enabled, background_location_enabled,
    emergency_location_enabled, emergency_audio_preference, emergency_video_preference, updated_at
  )
  values (
    current_user_id, partner_user_id, effective_location, effective_background,
    coalesce(enable_emergency_location, false), coalesce(allow_emergency_audio, false),
    coalesce(allow_emergency_video, false), now()
  )
  on conflict (user_id) do update set
    partner_id = excluded.partner_id,
    location_enabled = excluded.location_enabled,
    background_location_enabled = excluded.background_location_enabled,
    emergency_location_enabled = excluded.emergency_location_enabled,
    emergency_audio_preference = excluded.emergency_audio_preference,
    emergency_video_preference = excluded.emergency_video_preference,
    updated_at = now();
  if not effective_location then
    delete from public.location_updates where user_id = current_user_id;
  end if;
end;
$$;
revoke all on function public.set_sharing_preferences(boolean, boolean, boolean, boolean, boolean) from public;
grant execute on function public.set_sharing_preferences(boolean, boolean, boolean, boolean, boolean) to authenticated;

drop function if exists public.upsert_my_location(double precision, double precision, double precision);
create or replace function public.upsert_my_location(
  lat double precision,
  lon double precision,
  accuracy double precision default null,
  battery_lvl double precision default null,
  charging boolean default null,
  net_type text default null,
  net_connected boolean default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  clean_net_type text := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(net_type, '')), 32), '');
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if lat is null or lon is null or lat not between -90 and 90 or lon not between -180 and 180
    or (accuracy is not null and (accuracy < 0 or accuracy > 100000)) then
    raise exception 'Invalid location';
  end if;
  if battery_lvl is not null and (battery_lvl < 0 or battery_lvl > 1) then
    raise exception 'Invalid battery level';
  end if;
  if not (
    exists (select 1 from public.permissions p join public.couples c
      on c.status = 'active' and ((c.user_one = p.user_id and c.user_two = p.partner_id) or (c.user_two = p.user_id and c.user_one = p.partner_id))
      where p.user_id = current_user_id and p.location_enabled)
    or exists (select 1 from public.permissions p join public.emergency_sessions s
      on s.activated_by = current_user_id and s.status = 'active'
      where p.user_id = current_user_id and p.emergency_location_enabled)
  ) then
    raise exception 'Enable location sharing or emergency location consent first';
  end if;
  insert into public.location_updates (
    user_id, latitude, longitude, accuracy_meters,
    battery_level, battery_charging, network_type, network_connected, updated_at
  )
  values (
    current_user_id, lat, lon, accuracy,
    battery_lvl, charging, clean_net_type, net_connected, now()
  )
  on conflict (user_id) do update set
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    accuracy_meters = excluded.accuracy_meters,
    battery_level = excluded.battery_level,
    battery_charging = excluded.battery_charging,
    network_type = excluded.network_type,
    network_connected = excluded.network_connected,
    updated_at = now();
end;
$$;
revoke all on function public.upsert_my_location(double precision, double precision, double precision, double precision, boolean, text, boolean) from public;
grant execute on function public.upsert_my_location(double precision, double precision, double precision, double precision, boolean, text, boolean) to authenticated;

-- 2. Private avatars Storage bucket
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'avatars') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('avatars', 'avatars', false, 5242880, array['image/jpeg','image/png','image/webp','image/heic']);
  end if;
end $$;

drop policy if exists "Users and active partners can read private avatars" on storage.objects;
create policy "Users and active partners can read private avatars"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.couples c
        where c.status = 'active'
          and auth.uid() in (c.user_one, c.user_two)
          and (storage.foldername(name))[1] in (c.user_one::text, c.user_two::text)
      )
    )
  );

drop policy if exists "Users can upload their own private avatar" on storage.objects;
create policy "Users can upload their own private avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can delete their own private avatar" on storage.objects;
create policy "Users can delete their own private avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 3. Call signaling
create table if not exists public.call_sessions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  caller_id uuid not null references auth.users(id) on delete cascade,
  callee_id uuid not null references auth.users(id) on delete cascade,
  call_type text not null check (call_type in ('audio', 'video')),
  room_name text not null check (char_length(room_name) between 1 and 120),
  status text not null default 'ringing' check (status in ('ringing', 'active', 'declined', 'missed', 'ended')),
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  constraint call_sessions_distinct_users check (caller_id <> callee_id)
);
create index if not exists call_sessions_couple_recent_idx
  on public.call_sessions (couple_id, started_at desc);
create index if not exists call_sessions_callee_ringing_idx
  on public.call_sessions (callee_id) where status = 'ringing';

alter table public.call_sessions enable row level security;
grant select on public.call_sessions to authenticated;

drop policy if exists "Active couple participants can view call sessions" on public.call_sessions;
create policy "Active couple participants can view call sessions"
  on public.call_sessions for select to authenticated
  using (
    auth.uid() in (caller_id, callee_id)
    and exists (
      select 1 from public.couples c
      where c.id = call_sessions.couple_id
        and c.status = 'active'
        and auth.uid() in (c.user_one, c.user_two)
    )
  );

create or replace function public.start_call(kind text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
  partner_id uuid;
  new_call_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if kind not in ('audio', 'video') then raise exception 'Invalid call type'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781205);
  select c.* into active_couple
  from public.couples c
  where c.status = 'active' and current_user_id in (c.user_one, c.user_two)
  for update;
  if not found then raise exception 'Pair with someone before starting a call'; end if;
  partner_id := case when current_user_id = active_couple.user_one then active_couple.user_two else active_couple.user_one end;
  -- Expire stale ringing calls older than 2 minutes.
  update public.call_sessions set status = 'missed', ended_at = now()
  where couple_id = active_couple.id and status = 'ringing' and started_at < now() - interval '2 minutes';
  if exists (select 1 from public.call_sessions where couple_id = active_couple.id and status in ('ringing', 'active')) then
    raise exception 'A call is already in progress';
  end if;
  insert into public.call_sessions (couple_id, caller_id, callee_id, call_type, room_name)
  values (active_couple.id, current_user_id, partner_id, kind, 'nearus-' || active_couple.id::text)
  returning id into new_call_id;
  return new_call_id;
end;
$$;
revoke all on function public.start_call(text) from public;
grant execute on function public.start_call(text) to authenticated;

create or replace function public.answer_call(target_call_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  target public.call_sessions%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select s.* into target from public.call_sessions s where s.id = target_call_id for update;
  if not found or target.callee_id <> current_user_id or target.status <> 'ringing' then
    raise exception 'Incoming call not found';
  end if;
  update public.call_sessions set status = 'active', answered_at = now() where id = target.id;
end;
$$;
revoke all on function public.answer_call(uuid) from public;
grant execute on function public.answer_call(uuid) to authenticated;

create or replace function public.decline_call(target_call_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  target public.call_sessions%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select s.* into target from public.call_sessions s where s.id = target_call_id for update;
  if not found or current_user_id not in (target.caller_id, target.callee_id) or target.status <> 'ringing' then
    raise exception 'Call cannot be declined';
  end if;
  update public.call_sessions set status = 'declined', ended_at = now() where id = target.id;
end;
$$;
revoke all on function public.decline_call(uuid) from public;
grant execute on function public.decline_call(uuid) to authenticated;

create or replace function public.end_call(target_call_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  target public.call_sessions%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select s.* into target from public.call_sessions s where s.id = target_call_id for update;
  if not found or current_user_id not in (target.caller_id, target.callee_id) then
    raise exception 'Call not found';
  end if;
  if target.status in ('ringing', 'active') then
    update public.call_sessions
    set status = case when target.status = 'ringing' and target.caller_id = current_user_id then 'ended'
                      when target.status = 'ringing' then 'declined'
                      else 'ended' end,
        ended_at = now()
    where id = target.id;
  end if;
end;
$$;
revoke all on function public.end_call(uuid) from public;
grant execute on function public.end_call(uuid) to authenticated;

-- Update end_pairing to also reset background_location_enabled and terminate active calls.
create or replace function public.end_pairing()
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);

  select c.* into active_couple
  from public.couples c
  where c.status = 'active' and current_user_id in (c.user_one, c.user_two)
  for update;

  if found then
    update public.couples set status = 'ended', ended_at = now() where id = active_couple.id;
    delete from public.location_updates where user_id in (active_couple.user_one, active_couple.user_two);
    update public.permissions
    set location_enabled = false,
        background_location_enabled = false,
        emergency_location_enabled = false,
        emergency_audio_preference = false,
        emergency_video_preference = false,
        updated_at = now()
    where user_id in (active_couple.user_one, active_couple.user_two);
    update public.call_sessions set status = 'ended', ended_at = now()
    where couple_id = active_couple.id and status in ('ringing', 'active');
  end if;

  update public.invitations set status = 'cancelled'
  where status = 'pending' and inviter_id = current_user_id;
end;
$$;
revoke all on function public.end_pairing() from public;
grant execute on function public.end_pairing() to authenticated;

-- 4. Push retry & receipt tracking
alter table public.notification_deliveries
  drop constraint if exists notification_deliveries_source_type_check;
alter table public.notification_deliveries
  add constraint notification_deliveries_source_type_check
  check (source_type in ('heartbeat', 'emergency', 'call'));

alter table public.notification_deliveries
  add column if not exists attempts smallint not null default 1 check (attempts between 1 and 10),
  add column if not exists next_retry_at timestamptz,
  add column if not exists receipt_status text check (receipt_status is null or receipt_status in ('ok', 'error')),
  add column if not exists last_receipt_checked_at timestamptz;

create index if not exists notification_deliveries_retry_idx
  on public.notification_deliveries (next_retry_at)
  where status = 'failed' and attempts < 3 and next_retry_at is not null;
create index if not exists notification_deliveries_receipt_idx
  on public.notification_deliveries (last_receipt_checked_at)
  where status = 'sent' and provider_ticket_id is not null and receipt_status is null;

-- 5. Security / audit history & sanitized pairing history
create table if not exists public.security_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in (
    'sign_in', 'paired', 'unpaired', 'location_changed',
    'background_location_changed', 'emergency_started', 'emergency_ended',
    'device_revoked', 'avatar_updated', 'call_started'
  )),
  device_label text check (device_label is null or char_length(device_label) <= 80),
  metadata jsonb not null default '{}'::jsonb check (pg_catalog.octet_length(metadata::text) <= 2048),
  created_at timestamptz not null default now()
);
create index if not exists security_events_user_recent_idx
  on public.security_events (user_id, created_at desc);

alter table public.security_events enable row level security;
grant select on public.security_events to authenticated;

drop policy if exists "Users view their own security events" on public.security_events;
create policy "Users view their own security events"
  on public.security_events for select to authenticated
  using (user_id = auth.uid());

create or replace function public.log_security_event(
  kind text,
  label text default null,
  details jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  safe_details jsonb := coalesce(details, '{}'::jsonb);
begin
  if current_user_id is null then return; end if;
  if kind not in (
    'sign_in', 'paired', 'unpaired', 'location_changed',
    'background_location_changed', 'emergency_started', 'emergency_ended',
    'device_revoked', 'avatar_updated', 'call_started'
  ) then
    raise exception 'Invalid security event';
  end if;
  if pg_catalog.octet_length(safe_details::text) > 2048 then
    safe_details := '{}'::jsonb;
  end if;
  insert into public.security_events (user_id, event_type, device_label, metadata)
  values (current_user_id, kind, nullif(pg_catalog.left(pg_catalog.btrim(coalesce(label, '')), 80), ''), safe_details);
end;
$$;
revoke all on function public.log_security_event(text, text, jsonb) from public;
grant execute on function public.log_security_event(text, text, jsonb) to authenticated;

create or replace function public.get_pairing_history()
returns table (id uuid, status text, created_at timestamptz, ended_at timestamptz)
language sql security definer set search_path = '' as $$
  select c.id, c.status, c.created_at, c.ended_at
  from public.couples c
  where auth.uid() in (c.user_one, c.user_two)
  order by c.created_at desc
  limit 20;
$$;
revoke all on function public.get_pairing_history() from public;
grant execute on function public.get_pairing_history() to authenticated;

-- 6. Safe Realtime publication
do $$
declare
  target_table text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach target_table in array array['call_sessions', 'heartbeat_events', 'location_updates', 'emergency_sessions'] loop
      if not exists (
        select 1 from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = target_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', target_table);
      end if;
    end loop;
  end if;
end $$;
