-- NearUs Module 07B — Mutual opt-in Live Check-in & Quick Voice permissions.
-- All toggles default to false, require explicit enablement by BOTH partners,
-- are immediately revocable, and reset to false upon unpairing.

alter table public.permissions
  add column if not exists live_camera_checkin_enabled boolean not null default false,
  add column if not exists live_audio_checkin_enabled boolean not null default false,
  add column if not exists live_voice_drop_enabled boolean not null default false;

create or replace function public.set_live_checkin_preferences(
  allow_camera boolean default false,
  allow_audio boolean default false,
  allow_voice boolean default false
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  partner_user_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  select case when c.user_one = current_user_id then c.user_two else c.user_one end
    into partner_user_id
    from public.couples c
    where c.status = 'active' and current_user_id in (c.user_one, c.user_two);
  if partner_user_id is null then raise exception 'An active pairing is required'; end if;

  insert into public.permissions (
    user_id, partner_id,
    live_camera_checkin_enabled, live_audio_checkin_enabled, live_voice_drop_enabled,
    updated_at
  )
  values (
    current_user_id, partner_user_id,
    coalesce(allow_camera, false), coalesce(allow_audio, false), coalesce(allow_voice, false),
    now()
  )
  on conflict (user_id) do update set
    partner_id = excluded.partner_id,
    live_camera_checkin_enabled = excluded.live_camera_checkin_enabled,
    live_audio_checkin_enabled = excluded.live_audio_checkin_enabled,
    live_voice_drop_enabled = excluded.live_voice_drop_enabled,
    updated_at = now();
end;
$$;
revoke all on function public.set_live_checkin_preferences(boolean, boolean, boolean) from public;
grant execute on function public.set_live_checkin_preferences(boolean, boolean, boolean) to authenticated;

-- Allow active partner to read only the mutual opt-in status flags.
drop policy if exists "Active partner can view live check-in flags" on public.permissions;
create policy "Active partner can view live check-in flags"
  on public.permissions for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.couples c
      where c.status = 'active'
        and auth.uid() in (c.user_one, c.user_two)
        and permissions.user_id in (c.user_one, c.user_two)
    )
  );

-- Ensure unpairing resets all live check-in permissions immediately.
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
        background_location_enabled = false,
        emergency_location_enabled = false,
        emergency_audio_preference = false,
        emergency_video_preference = false,
        live_camera_checkin_enabled = false,
        live_audio_checkin_enabled = false,
        live_voice_drop_enabled = false,
        updated_at = now()
    where user_id in (active_couple.user_one, active_couple.user_two);
  end if;

  update public.invitations set status = 'cancelled'
  where status = 'pending' and inviter_id = current_user_id;
end;
$$;
revoke all on function public.end_pairing() from public;
grant execute on function public.end_pairing() to authenticated;

-- Enable live profile photo & name sync on Home greeting via Realtime.
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'profiles'
    ) then
      alter publication supabase_realtime add table public.profiles;
    end if;
  end if;
end $$;
