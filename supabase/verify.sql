-- Read-only schema smoke check for the SQL Editor after all current migrations.
with expected(object_type, object_name, exists_now, details) as (
  select 'table', name, to_regclass('public.' || name) is not null, 'public schema'
  from unnest(array[
    'profiles','couples','invitations','heartbeat_events','permissions','location_updates',
    'memories','emergency_contacts','emergency_sessions','emergency_events',
    'notification_preferences','device_sessions','notification_deliveries'
  ]) as name
  union all
  select 'function', name, to_regprocedure(signature) is not null, signature
  from (values
    ('create_pairing_invitation','public.create_pairing_invitation()'),
    ('accept_pairing_invitation','public.accept_pairing_invitation(text)'),
    ('reject_pairing_invitation','public.reject_pairing_invitation(text)'),
    ('end_pairing','public.end_pairing()'),
    ('send_heartbeat','public.send_heartbeat(text,text)'),
    ('set_sharing_preferences','public.set_sharing_preferences(boolean,boolean,boolean,boolean)'),
    ('upsert_my_location','public.upsert_my_location(double precision,double precision,double precision)'),
    ('create_memory','public.create_memory(text,text,date)'),
    ('start_emergency','public.start_emergency(text)'),
    ('acknowledge_emergency','public.acknowledge_emergency(uuid)'),
    ('end_emergency','public.end_emergency(uuid,text)'),
    ('upsert_notification_preferences','public.upsert_notification_preferences(boolean,boolean,boolean,time without time zone,time without time zone,text)'),
    ('register_device with push token','public.register_device(uuid,text,text)'),
    ('revoke_device','public.revoke_device(uuid)')
  ) as functions(name, signature)
  union all
  select 'storage bucket', 'memories', exists(select 1 from storage.buckets where id = 'memories'), 'private bucket'
  union all
  select 'RLS', name, coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || name)), false), 'row level security enabled'
  from unnest(array[
    'profiles','couples','invitations','heartbeat_events','permissions','location_updates',
    'memories','emergency_contacts','emergency_sessions','emergency_events',
    'notification_preferences','device_sessions','notification_deliveries'
  ]) as name
)
select object_type, object_name, exists_now as passed, details
from expected
order by object_type, object_name;
