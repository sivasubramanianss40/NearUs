-- Reliability and privacy fixes:
-- 1. Allow underscores/dots in Expo push tokens (base64url variants).
-- 2. Reset sharing permissions and delete stored locations when unpairing so re-pairing never resumes sharing silently.
-- 3. Validate timezones in upsert_notification_preferences against pg_timezone_names.
-- 4. Enable Realtime publication on core live tables if supabase_realtime exists.

create or replace function public.register_device(device_key uuid, label text, expo_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); session_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if device_key is null or char_length(coalesce(label, '')) not between 1 and 80
    or expo_token is null or expo_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9._-]+\]$' then
    raise exception 'Invalid device or push token';
  end if;
  insert into public.device_sessions (user_id, device_key, device_label, push_token)
  values (current_user_id, device_key, label, expo_token)
  on conflict (user_id, device_key) do update set device_label = excluded.device_label,
    push_token = excluded.push_token, last_seen_at = now(), revoked_at = null
  returning id into session_id;
  return session_id;
end;
$$;
revoke all on function public.register_device(uuid, text, text) from public;
grant execute on function public.register_device(uuid, text, text) to authenticated;

create or replace function public.end_pairing()
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
    update public.couples set status = 'ended', ended_at = now()
    where id = active_couple.id;

    delete from public.location_updates
    where user_id in (active_couple.user_one, active_couple.user_two);

    update public.permissions
    set location_enabled = false,
        emergency_location_enabled = false,
        emergency_audio_preference = false,
        emergency_video_preference = false,
        updated_at = now()
    where user_id in (active_couple.user_one, active_couple.user_two);
  end if;

  update public.invitations set status = 'cancelled'
  where status = 'pending' and inviter_id = current_user_id;
end;
$$;
revoke all on function public.end_pairing() from public;
grant execute on function public.end_pairing() to authenticated;

create or replace function public.upsert_notification_preferences(
  heartbeat_on boolean default true,
  emergency_on boolean default true,
  quiet_enabled boolean default false,
  quiet_start time default null,
  quiet_end time default null,
  timezone_name text default 'UTC'
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  clean_tz text := coalesce(nullif(pg_catalog.btrim(timezone_name), ''), 'UTC');
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if coalesce(quiet_enabled, false) and (quiet_start is null or quiet_end is null) then
    raise exception 'Quiet hours need a start and end time';
  end if;
  if char_length(clean_tz) not between 1 and 64
    or not exists (select 1 from pg_catalog.pg_timezone_names tz where tz.name = clean_tz) then
    raise exception 'Invalid time zone';
  end if;
  insert into public.notification_preferences (
    user_id, heartbeat_enabled, emergency_enabled, quiet_hours_enabled,
    quiet_hours_start, quiet_hours_end, timezone, updated_at
  )
  values (
    current_user_id, coalesce(heartbeat_on, true), coalesce(emergency_on, true), coalesce(quiet_enabled, false),
    case when coalesce(quiet_enabled, false) then quiet_start else null end,
    case when coalesce(quiet_enabled, false) then quiet_end else null end,
    clean_tz, now()
  )
  on conflict (user_id) do update set
    heartbeat_enabled = excluded.heartbeat_enabled,
    emergency_enabled = excluded.emergency_enabled,
    quiet_hours_enabled = excluded.quiet_hours_enabled,
    quiet_hours_start = excluded.quiet_hours_start,
    quiet_hours_end = excluded.quiet_hours_end,
    timezone = excluded.timezone,
    updated_at = now();
end;
$$;
revoke all on function public.upsert_notification_preferences(boolean, boolean, boolean, time, time, text) from public;
grant execute on function public.upsert_notification_preferences(boolean, boolean, boolean, time, time, text) to authenticated;

do $$
declare
  target_table text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach target_table in array array['heartbeat_events', 'location_updates', 'emergency_sessions'] loop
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
