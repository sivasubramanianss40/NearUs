-- Clear any stale/stuck ringing or active calls and harden start_call() so
-- abandoned calls can never permanently block starting a new voice or video call.

update public.call_sessions
set status = case when status = 'ringing' then 'missed' else 'ended' end,
    ended_at = now()
where status in ('ringing', 'active');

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

  -- Expire stale ringing calls (> 50s) and abandoned active calls (> 2h or unanswered).
  update public.call_sessions set status = 'missed', ended_at = now()
  where couple_id = active_couple.id
    and status = 'ringing'
    and started_at < now() - interval '50 seconds';

  update public.call_sessions set status = 'ended', ended_at = now()
  where couple_id = active_couple.id
    and status = 'active'
    and (answered_at is null or coalesce(answered_at, started_at) < now() - interval '2 hours');

  -- If the caller themselves left an earlier call open, close it cleanly so they aren't stuck.
  update public.call_sessions set status = 'ended', ended_at = now()
  where couple_id = active_couple.id
    and status in ('ringing', 'active')
    and caller_id = current_user_id;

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
