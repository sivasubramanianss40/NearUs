-- Read-only checks. Review policies and ensure private RPCs are not callable as anon.
select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'profiles','couples','invitations','heartbeat_events','permissions','location_updates',
    'memories','emergency_contacts','emergency_sessions','emergency_events',
    'notification_preferences','device_sessions','notification_deliveries'
  )
order by tablename, policyname;

select p.proname as function_name,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_pairing_invitation','accept_pairing_invitation','reject_pairing_invitation','end_pairing',
    'send_heartbeat','set_sharing_preferences','upsert_my_location','create_memory','start_emergency',
    'acknowledge_emergency','end_emergency','upsert_notification_preferences','register_device','revoke_device'
  )
order by p.proname;
