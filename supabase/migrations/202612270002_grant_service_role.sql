-- Ensure Supabase Edge Functions (running with the service_role key) always have
-- explicit access to all tables they read/write during push dispatch, retries,
-- safety timers, LiveKit token validation, and account deletion.

grant usage on schema public to service_role;

grant select, insert, update, delete on table
  public.profiles,
  public.couples,
  public.heartbeat_events,
  public.permissions,
  public.location_updates,
  public.memories,
  public.emergency_sessions,
  public.emergency_events,
  public.notification_preferences,
  public.device_sessions,
  public.notification_deliveries,
  public.call_sessions,
  public.safety_timers
to service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
