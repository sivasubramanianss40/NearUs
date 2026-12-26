-- Fix PL/pgSQL 42702 error: column reference "device_key" is ambiguous
-- Parameter `device_key` collided with `public.device_sessions.device_key` inside
-- `ON CONFLICT (user_id, device_key)`. Keeps the exact same parameter names so
-- existing app builds work immediately without rebuilding.

create or replace function public.register_device(device_key uuid, label text, expo_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  current_user_id uuid := auth.uid();
  in_device_key uuid := register_device.device_key;
  in_label text := register_device.label;
  in_expo_token text := register_device.expo_token;
  session_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in required';
  end if;
  if in_device_key is null
    or char_length(coalesce(in_label, '')) not between 1 and 80
    or in_expo_token is null
    or in_expo_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9._-]+\]$' then
    raise exception 'Invalid device or push token';
  end if;

  insert into public.device_sessions (user_id, device_key, device_label, push_token)
  values (current_user_id, in_device_key, in_label, in_expo_token)
  on conflict (user_id, device_key) do update set
    device_label = excluded.device_label,
    push_token = excluded.push_token,
    last_seen_at = now(),
    revoked_at = null
  returning id into session_id;

  return session_id;
end;
$$;

revoke all on function public.register_device(uuid, text, text) from public;
grant execute on function public.register_device(uuid, text, text) to authenticated;
