alter table public.heartbeat_events add column if not exists message text;
alter table public.heartbeat_events drop constraint if exists heartbeat_events_event_type_check;
alter table public.heartbeat_events add constraint heartbeat_events_event_type_check
  check (event_type in ('thinking_of_you', 'hug', 'kiss', 'good_morning', 'good_night', 'missing_you', 'custom'));
alter table public.heartbeat_events drop constraint if exists heartbeat_events_message_check;
alter table public.heartbeat_events add constraint heartbeat_events_message_check
  check (message is null or char_length(message) <= 240);

drop function if exists public.send_heartbeat(text);
create or replace function public.send_heartbeat(event_kind text, message_text text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  active_couple public.couples%rowtype;
  recipient_id uuid;
  heartbeat_id uuid;
  clean_message text := nullif(pg_catalog.btrim(message_text), '');
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if event_kind not in ('thinking_of_you', 'hug', 'kiss', 'good_morning', 'good_night', 'missing_you', 'custom') then
    raise exception 'Unsupported connection message';
  end if;
  if event_kind = 'custom' and (clean_message is null or char_length(clean_message) > 240) then
    raise exception 'Custom messages must contain 1 to 240 characters';
  elsif event_kind <> 'custom' then
    clean_message := null;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  if (select count(*) from public.heartbeat_events e where e.sender_id = current_user_id and e.created_at > now() - interval '1 minute') >= 10 then
    raise exception 'You are sending messages too quickly. Wait a minute and try again';
  end if;
  select c.* into active_couple
    from public.couples c where c.status = 'active' and current_user_id in (c.user_one, c.user_two) for update;
  if not found then raise exception 'Pair with someone before sending a connection message'; end if;
  recipient_id := case when current_user_id = active_couple.user_one then active_couple.user_two else active_couple.user_one end;
  insert into public.heartbeat_events (couple_id, sender_id, receiver_id, event_type, message)
  values (active_couple.id, current_user_id, recipient_id, event_kind, clean_message)
  returning id into heartbeat_id;
  return heartbeat_id;
end;
$$;
revoke all on function public.send_heartbeat(text, text) from public;
grant execute on function public.send_heartbeat(text, text) to authenticated;

create or replace function public.upsert_my_location(lat double precision, lon double precision, accuracy double precision default null)
returns void language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if lat is null or lon is null or lat not between -90 and 90 or lon not between -180 and 180
    or (accuracy is not null and (accuracy < 0 or accuracy > 100000)) then raise exception 'Invalid location'; end if;
  if not (
    exists (select 1 from public.permissions p join public.couples c
      on c.status = 'active' and ((c.user_one = p.user_id and c.user_two = p.partner_id) or (c.user_two = p.user_id and c.user_one = p.partner_id))
      where p.user_id = current_user_id and p.location_enabled)
    or exists (select 1 from public.permissions p join public.emergency_sessions s
      on s.activated_by = current_user_id and s.status = 'active'
      where p.user_id = current_user_id and p.emergency_location_enabled)
  ) then raise exception 'Enable location sharing or emergency location consent first'; end if;
  insert into public.location_updates (user_id, latitude, longitude, accuracy_meters, updated_at)
  values (current_user_id, lat, lon, accuracy, now())
  on conflict (user_id) do update set latitude = excluded.latitude, longitude = excluded.longitude,
    accuracy_meters = excluded.accuracy_meters, updated_at = now();
end;
$$;
revoke all on function public.upsert_my_location(double precision, double precision, double precision) from public;
grant execute on function public.upsert_my_location(double precision, double precision, double precision) to authenticated;
