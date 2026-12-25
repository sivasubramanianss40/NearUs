alter table public.device_sessions add column if not exists push_token text;
create index if not exists device_sessions_push_token_active_idx
  on public.device_sessions (user_id) where push_token is not null and revoked_at is null;

create table if not exists public.notification_deliveries (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  source_type text not null check (source_type in ('heartbeat', 'emergency')),
  source_id uuid not null,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  push_token text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  provider_ticket_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_type, source_id, push_token)
);
create index if not exists notification_deliveries_recipient_idx
  on public.notification_deliveries (recipient_id, created_at desc);
alter table public.notification_deliveries enable row level security;

create or replace function public.register_device(device_key uuid, label text, expo_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare current_user_id uuid := auth.uid(); session_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if device_key is null or char_length(coalesce(label, '')) not between 1 and 80
    or expo_token is null or expo_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9-]+\]$' then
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
