-- Ensure Supabase Edge Functions (running with the service_role key) always have
-- explicit access to all existing backend tables they read/write during push
-- dispatch, retries, safety timers, LiveKit token validation, and account deletion.

grant usage on schema public to service_role;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'profiles',
    'couples',
    'heartbeat_events',
    'permissions',
    'location_updates',
    'memories',
    'emergency_sessions',
    'emergency_events',
    'notification_preferences',
    'device_sessions',
    'notification_deliveries',
    'call_sessions',
    'safety_timers'
  ] loop
    if to_regclass(format('public.%I', tbl)) is not null then
      execute format('grant select, insert, update, delete on table public.%I to service_role', tbl);
    end if;
  end loop;
end;
$$;

alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
