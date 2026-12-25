-- Private, consent-controlled data for Orbit, Memories, Emergency, and Security Center.

create table if not exists public.permissions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  partner_id uuid not null references auth.users(id) on delete cascade,
  location_enabled boolean not null default false,
  emergency_location_enabled boolean not null default false,
  emergency_audio_preference boolean not null default false,
  emergency_video_preference boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint permissions_distinct_users check (user_id <> partner_id)
);

create table if not exists public.location_updates (
  user_id uuid primary key references auth.users(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_meters double precision check (accuracy_meters is null or accuracy_meters between 0 and 100000),
  updated_at timestamptz not null default now()
);

create table if not exists public.memories (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  media_path text,
  caption text not null default '' check (char_length(caption) <= 2000),
  memory_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memories_content_present check (media_path is not null or char_length(caption) > 0)
);
create index if not exists memories_couple_recent_idx on public.memories (couple_id, created_at desc);

create table if not exists public.emergency_contacts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_name text not null check (char_length(trim(contact_name)) between 1 and 80),
  contact_phone text not null check (char_length(contact_phone) between 3 and 40),
  priority smallint not null default 1 check (priority between 1 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists emergency_contacts_owner_idx on public.emergency_contacts (user_id, priority, created_at);

create table if not exists public.emergency_sessions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  activated_by uuid not null references auth.users(id) on delete cascade,
  couple_id uuid references public.couples(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'cancelled', 'resolved')),
  activation_level text not null default 'sos' check (activation_level in ('sos', 'check_in')),
  started_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null,
  ended_at timestamptz
);
create unique index if not exists emergency_one_active_per_user
  on public.emergency_sessions (activated_by) where status = 'active';
create index if not exists emergency_sessions_couple_recent_idx
  on public.emergency_sessions (couple_id, started_at desc);

create table if not exists public.emergency_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  session_id uuid not null references public.emergency_sessions(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('activated', 'acknowledged', 'cancelled', 'resolved', 'safe_arrival')),
  metadata jsonb not null default '{}'::jsonb check (pg_catalog.octet_length(metadata::text) <= 4096),
  created_at timestamptz not null default now()
);
create index if not exists emergency_events_session_idx on public.emergency_events (session_id, created_at);

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  heartbeat_enabled boolean not null default true,
  emergency_enabled boolean not null default true,
  quiet_hours_enabled boolean not null default false,
  quiet_hours_start time,
  quiet_hours_end time,
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  updated_at timestamptz not null default now(),
  constraint quiet_hours_valid check (
    not quiet_hours_enabled or (quiet_hours_start is not null and quiet_hours_end is not null)
  )
);

create table if not exists public.device_sessions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key uuid not null,
  device_label text not null default 'This device' check (char_length(device_label) between 1 and 80),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, device_key)
);
create index if not exists device_sessions_owner_idx on public.device_sessions (user_id, last_seen_at desc);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
  for each row execute function public.touch_updated_at();
drop trigger if exists permissions_touch_updated_at on public.permissions;
create trigger permissions_touch_updated_at before update on public.permissions
  for each row execute function public.touch_updated_at();
drop trigger if exists memories_touch_updated_at on public.memories;
create trigger memories_touch_updated_at before update on public.memories
  for each row execute function public.touch_updated_at();
drop trigger if exists emergency_contacts_touch_updated_at on public.emergency_contacts;
create trigger emergency_contacts_touch_updated_at before update on public.emergency_contacts
  for each row execute function public.touch_updated_at();
drop trigger if exists notification_preferences_touch_updated_at on public.notification_preferences;
create trigger notification_preferences_touch_updated_at before update on public.notification_preferences
  for each row execute function public.touch_updated_at();

alter table public.permissions enable row level security;
alter table public.location_updates enable row level security;
alter table public.memories enable row level security;
alter table public.emergency_contacts enable row level security;
alter table public.emergency_sessions enable row level security;
alter table public.emergency_events enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.device_sessions enable row level security;

grant select on public.permissions, public.location_updates, public.memories,
  public.emergency_contacts, public.emergency_sessions, public.emergency_events,
  public.notification_preferences, public.device_sessions to authenticated;
grant insert, update, delete on public.memories to authenticated;
grant insert, update, delete on public.emergency_contacts to authenticated;

create policy "Pair members can view sharing preferences"
  on public.permissions for select to authenticated
  using (auth.uid() in (user_id, partner_id) and exists (
    select 1 from public.couples c where c.status = 'active'
      and ((c.user_one = permissions.user_id and c.user_two = permissions.partner_id)
        or (c.user_two = permissions.user_id and c.user_one = permissions.partner_id))
  ));

create policy "Owners and explicitly authorized partners can view latest location"
  on public.location_updates for select to authenticated
  using (auth.uid() = user_id or exists (
    select 1 from public.permissions p join public.couples c
      on c.status = 'active'
      and ((c.user_one = p.user_id and c.user_two = p.partner_id)
        or (c.user_two = p.user_id and c.user_one = p.partner_id))
    where p.user_id = location_updates.user_id and p.partner_id = auth.uid()
      and p.location_enabled
  ) or exists (
    select 1 from public.permissions p join public.couples c
      on c.status = 'active'
      and ((c.user_one = p.user_id and c.user_two = p.partner_id)
        or (c.user_two = p.user_id and c.user_one = p.partner_id))
    join public.emergency_sessions s on s.couple_id = c.id and s.activated_by = location_updates.user_id and s.status = 'active'
    where p.user_id = location_updates.user_id and p.partner_id = auth.uid()
      and p.emergency_location_enabled
  ));

create policy "Active couple members can view memories"
  on public.memories for select to authenticated
  using (exists (select 1 from public.couples c where c.id = memories.couple_id
    and c.status = 'active' and auth.uid() in (c.user_one, c.user_two)));
create policy "Memory authors can update their memories while paired"
  on public.memories for update to authenticated
  using (uploaded_by = auth.uid() and exists (select 1 from public.couples c where c.id = memories.couple_id
    and c.status = 'active' and auth.uid() in (c.user_one, c.user_two)))
  with check (uploaded_by = auth.uid() and exists (select 1 from public.couples c where c.id = memories.couple_id
    and c.status = 'active' and auth.uid() in (c.user_one, c.user_two)));
create policy "Memory authors can delete their memories"
  on public.memories for delete to authenticated using (uploaded_by = auth.uid());

create policy "Users manage their own emergency contacts"
  on public.emergency_contacts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Emergency participants can view sessions"
  on public.emergency_sessions for select to authenticated
  using (activated_by = auth.uid() or exists (select 1 from public.couples c
    where c.id = emergency_sessions.couple_id and c.status = 'active'
      and auth.uid() in (c.user_one, c.user_two)));
create policy "Emergency participants can view event history"
  on public.emergency_events for select to authenticated
  using (actor_id = auth.uid() or exists (select 1 from public.emergency_sessions s
    where s.id = emergency_events.session_id and (s.activated_by = auth.uid() or exists (
      select 1 from public.couples c where c.id = s.couple_id and c.status = 'active'
        and auth.uid() in (c.user_one, c.user_two)))));
create policy "Users manage their own notification preferences"
  on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users view their own device sessions"
  on public.device_sessions for select to authenticated using (user_id = auth.uid());

create or replace function public.set_sharing_preferences(
  enable_location boolean,
  enable_emergency_location boolean,
  allow_emergency_audio boolean default false,
  allow_emergency_video boolean default false
)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); partner_user_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  select case when c.user_one = current_user_id then c.user_two else c.user_one end
    into partner_user_id from public.couples c
    where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  if partner_user_id is null then raise exception 'An active pairing is required'; end if;
  insert into public.permissions (user_id, partner_id, location_enabled, emergency_location_enabled,
    emergency_audio_preference, emergency_video_preference, updated_at)
  values (current_user_id, partner_user_id, coalesce(enable_location, false),
    coalesce(enable_emergency_location, false), coalesce(allow_emergency_audio, false),
    coalesce(allow_emergency_video, false), now())
  on conflict (user_id) do update set partner_id = excluded.partner_id,
    location_enabled = excluded.location_enabled,
    emergency_location_enabled = excluded.emergency_location_enabled,
    emergency_audio_preference = excluded.emergency_audio_preference,
    emergency_video_preference = excluded.emergency_video_preference, updated_at = now();
  if not coalesce(enable_location, false) then
    delete from public.location_updates where user_id = current_user_id;
  end if;
end;
$$;

create or replace function public.upsert_my_location(lat double precision, lon double precision, accuracy double precision default null)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if lat is null or lon is null or lat not between -90 and 90 or lon not between -180 and 180
    or (accuracy is not null and (accuracy < 0 or accuracy > 100000)) then raise exception 'Invalid location'; end if;
  if not exists (select 1 from public.permissions p where p.user_id = current_user_id and p.location_enabled
    and exists (select 1 from public.couples c where c.status = 'active'
      and ((c.user_one = p.user_id and c.user_two = p.partner_id) or (c.user_two = p.user_id and c.user_one = p.partner_id)))) then
    raise exception 'Enable location sharing with your active partner first';
  end if;
  insert into public.location_updates (user_id, latitude, longitude, accuracy_meters, updated_at)
  values (current_user_id, lat, lon, accuracy, now())
  on conflict (user_id) do update set latitude = excluded.latitude, longitude = excluded.longitude,
    accuracy_meters = excluded.accuracy_meters, updated_at = now();
end;
$$;

create or replace function public.create_memory(caption_text text, object_path text default null, for_date date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); active_couple_id uuid; new_memory_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if char_length(coalesce(caption_text, '')) > 2000 or (nullif(trim(caption_text), '') is null and object_path is null) then
    raise exception 'Invalid memory content';
  end if;
  select c.id into active_couple_id from public.couples c
    where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  if active_couple_id is null then raise exception 'An active pairing is required'; end if;
  if object_path is not null and (
    object_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,200}$'
    or split_part(object_path, '/', 1) <> active_couple_id::text
    or split_part(object_path, '/', 2) <> current_user_id::text
  ) then raise exception 'Invalid private memory path'; end if;
  insert into public.memories (couple_id, uploaded_by, media_path, caption, memory_date)
  values (active_couple_id, current_user_id, object_path, coalesce(caption_text, ''), for_date)
  returning id into new_memory_id;
  return new_memory_id;
end;
$$;

create or replace function public.start_emergency(activation text default 'sos')
returns uuid language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); active_couple_id uuid; new_session_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if activation not in ('sos', 'check_in') then raise exception 'Invalid emergency activation'; end if;
  select c.id into active_couple_id from public.couples c
    where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  insert into public.emergency_sessions (activated_by, couple_id, activation_level)
  values (current_user_id, active_couple_id, activation)
  returning id into new_session_id;
  insert into public.emergency_events (session_id, actor_id, event_type)
  values (new_session_id, current_user_id, 'activated');
  return new_session_id;
exception when unique_violation then
  raise exception 'You already have an active emergency session';
end;
$$;

create or replace function public.acknowledge_emergency(session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); target public.emergency_sessions%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select s.* into target from public.emergency_sessions s where s.id = session_id for update;
  if not found or target.status <> 'active' or target.activated_by = current_user_id
    or target.couple_id is null or not exists (select 1 from public.couples c where c.id = target.couple_id
      and c.status = 'active' and current_user_id in (c.user_one, c.user_two)) then
    raise exception 'Active emergency session not found';
  end if;
  update public.emergency_sessions set acknowledged_at = coalesce(acknowledged_at, now()), acknowledged_by = current_user_id
    where id = target.id;
  insert into public.emergency_events (session_id, actor_id, event_type)
  values (target.id, current_user_id, 'acknowledged');
end;
$$;

create or replace function public.end_emergency(session_id uuid, outcome text)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); target public.emergency_sessions%rowtype;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if outcome not in ('cancelled', 'resolved', 'safe_arrival') then raise exception 'Invalid emergency outcome'; end if;
  select s.* into target from public.emergency_sessions s where s.id = session_id for update;
  if not found or target.status <> 'active' or target.activated_by <> current_user_id then
    raise exception 'Only the person who activated this session can end it';
  end if;
  update public.emergency_sessions set status = case when outcome = 'cancelled' then 'cancelled' else 'resolved' end, ended_at = now()
    where id = target.id;
  insert into public.emergency_events (session_id, actor_id, event_type)
  values (target.id, current_user_id, outcome);
end;
$$;

create or replace function public.upsert_notification_preferences(
  heartbeat_on boolean default true, emergency_on boolean default true,
  quiet_enabled boolean default false, quiet_start time default null, quiet_end time default null,
  timezone_name text default 'UTC'
)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if coalesce(quiet_enabled, false) and (quiet_start is null or quiet_end is null) then raise exception 'Quiet hours need a start and end time'; end if;
  if timezone_name is null or char_length(timezone_name) not between 1 and 64 then raise exception 'Invalid time zone'; end if;
  insert into public.notification_preferences (user_id, heartbeat_enabled, emergency_enabled, quiet_hours_enabled,
    quiet_hours_start, quiet_hours_end, timezone, updated_at)
  values (current_user_id, coalesce(heartbeat_on, true), coalesce(emergency_on, true), coalesce(quiet_enabled, false),
    quiet_start, quiet_end, timezone_name, now())
  on conflict (user_id) do update set heartbeat_enabled = excluded.heartbeat_enabled,
    emergency_enabled = excluded.emergency_enabled, quiet_hours_enabled = excluded.quiet_hours_enabled,
    quiet_hours_start = excluded.quiet_hours_start, quiet_hours_end = excluded.quiet_hours_end,
    timezone = excluded.timezone, updated_at = now();
end;
$$;

create or replace function public.register_device(device_key uuid, label text default 'This device')
returns uuid language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); session_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if device_key is null or char_length(coalesce(label, '')) not between 1 and 80 then raise exception 'Invalid device information'; end if;
  insert into public.device_sessions (user_id, device_key, device_label)
  values (current_user_id, device_key, label)
  on conflict (user_id, device_key) do update set device_label = excluded.device_label,
    last_seen_at = now(), revoked_at = null
  returning id into session_id;
  return session_id;
end;
$$;

create or replace function public.revoke_device(device_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  update public.device_sessions set revoked_at = now()
    where id = device_session_id and user_id = current_user_id and revoked_at is null;
  if not found then raise exception 'Device session not found'; end if;
end;
$$;

do $$ begin
  if not exists (select 1 from storage.buckets where id = 'memories') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('memories', 'memories', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic']);
  end if;
end $$;

create policy "Active couple members can read private memory files"
  on storage.objects for select to authenticated
  using (bucket_id = 'memories' and exists (
    select 1 from public.couples c where c.id::text = (storage.foldername(name))[1]
      and c.status = 'active' and auth.uid() in (c.user_one, c.user_two)
  ));
create policy "Paired users can upload private memory files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'memories' and (storage.foldername(name))[2] = auth.uid()::text and exists (
    select 1 from public.couples c where c.id::text = (storage.foldername(name))[1]
      and c.status = 'active' and auth.uid() in (c.user_one, c.user_two)
  ));
create policy "Uploaders can delete their private memory files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'memories' and (storage.foldername(name))[2] = auth.uid()::text);

revoke all on function public.set_sharing_preferences(boolean, boolean, boolean, boolean) from public;
revoke all on function public.touch_updated_at() from public;
revoke all on function public.upsert_my_location(double precision, double precision, double precision) from public;
revoke all on function public.create_memory(text, text, date) from public;
revoke all on function public.start_emergency(text) from public;
revoke all on function public.acknowledge_emergency(uuid) from public;
revoke all on function public.end_emergency(uuid, text) from public;
revoke all on function public.upsert_notification_preferences(boolean, boolean, boolean, time, time, text) from public;
revoke all on function public.register_device(uuid, text) from public;
revoke all on function public.revoke_device(uuid) from public;
grant execute on function public.set_sharing_preferences(boolean, boolean, boolean, boolean) to authenticated;
grant execute on function public.upsert_my_location(double precision, double precision, double precision) to authenticated;
grant execute on function public.create_memory(text, text, date) to authenticated;
grant execute on function public.start_emergency(text) to authenticated;
grant execute on function public.acknowledge_emergency(uuid) to authenticated;
grant execute on function public.end_emergency(uuid, text) to authenticated;
grant execute on function public.upsert_notification_preferences(boolean, boolean, boolean, time, time, text) to authenticated;
grant execute on function public.register_device(uuid, text) to authenticated;
grant execute on function public.revoke_device(uuid) to authenticated;
