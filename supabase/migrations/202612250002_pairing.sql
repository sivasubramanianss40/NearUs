create table if not exists public.couples (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_one uuid not null references auth.users(id) on delete cascade,
  user_two uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint couples_distinct_users check (user_one < user_two)
);

create unique index if not exists couples_one_active_pair_per_user_one
  on public.couples (user_one) where status = 'active';
create unique index if not exists couples_one_active_pair_per_user_two
  on public.couples (user_two) where status = 'active';

create table if not exists public.invitations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  inviter_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz
);

create index if not exists invitations_inviter_pending_idx
  on public.invitations (inviter_id, created_at desc) where status = 'pending';

alter table public.couples enable row level security;
alter table public.invitations enable row level security;
grant select on public.couples to authenticated;
grant select on public.invitations to authenticated;

create policy "Paired users can view their pairing"
  on public.couples for select to authenticated
  using (auth.uid() = user_one or auth.uid() = user_two);
create policy "Inviters can view their invitations"
  on public.invitations for select to authenticated
  using (auth.uid() = inviter_id);

create policy "Paired users can view partner profile"
  on public.profiles for select to authenticated
  using (
    exists (
      select 1 from public.couples c
      where c.status = 'active'
        and ((c.user_one = auth.uid() and c.user_two = profiles.id)
          or (c.user_two = auth.uid() and c.user_one = profiles.id))
    )
  );

create or replace function public.create_pairing_invitation()
returns table (invitation_code text, invitation_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  new_code text := pg_catalog.substr(pg_catalog.gen_random_uuid()::text, 1, 18);
  expiration timestamptz := now() + interval '24 hours';
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  if exists (select 1 from public.couples c where c.status = 'active' and current_user_id in (c.user_one, c.user_two)) then
    raise exception 'You are already paired';
  end if;
  update public.invitations i set status = 'expired'
  where i.inviter_id = current_user_id and i.status = 'pending' and i.expires_at <= now();
  update public.invitations i set status = 'cancelled'
  where i.inviter_id = current_user_id and i.status = 'pending';
  insert into public.invitations (inviter_id, code_hash, expires_at)
  values (current_user_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new_code, 'UTF8')), 'hex'), expiration);
  return query select new_code, expiration;
end;
$$;

create or replace function public.accept_pairing_invitation(invitation_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  invite public.invitations%rowtype;
  first_user uuid;
  second_user uuid;
  new_couple_id uuid;
  normalized_code text := pg_catalog.lower(pg_catalog.btrim(invitation_code));
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if normalized_code is null or normalized_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$' then
    raise exception 'Invalid or expired invitation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  select i.* into invite from public.invitations i
  where i.code_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(normalized_code, 'UTF8')), 'hex')
  for update;
  if not found or invite.status <> 'pending' or invite.expires_at <= now() then
    raise exception 'Invalid or expired invitation';
  end if;
  if invite.inviter_id = current_user_id then raise exception 'You cannot accept your own invitation'; end if;
  first_user := least(invite.inviter_id, current_user_id);
  second_user := greatest(invite.inviter_id, current_user_id);
  if exists (
    select 1 from public.couples c
    where c.status = 'active' and (first_user in (c.user_one, c.user_two) or second_user in (c.user_one, c.user_two))
  ) then raise exception 'One of these accounts is already paired'; end if;
  insert into public.couples (user_one, user_two) values (first_user, second_user) returning id into new_couple_id;
  update public.invitations set status = 'accepted', accepted_by = current_user_id, accepted_at = now() where id = invite.id;
  update public.invitations set status = 'cancelled'
  where status = 'pending' and inviter_id in (first_user, second_user) and id <> invite.id;
  return new_couple_id;
end;
$$;

create or replace function public.end_pairing()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  update public.couples set status = 'ended', ended_at = now()
  where status = 'active' and current_user_id in (user_one, user_two);
  update public.invitations set status = 'cancelled'
  where status = 'pending' and inviter_id = current_user_id;
end;
$$;

create or replace function public.reject_pairing_invitation(invitation_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  invite public.invitations%rowtype;
  normalized_code text := pg_catalog.lower(pg_catalog.btrim(invitation_code));
begin
  if current_user_id is null then raise exception 'Sign in required'; end if;
  if normalized_code is null or normalized_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$' then
    raise exception 'Invalid or expired invitation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(781204);
  select i.* into invite from public.invitations i
  where i.code_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(normalized_code, 'UTF8')), 'hex')
  for update;
  if not found or invite.status <> 'pending' or invite.expires_at <= now() then
    raise exception 'Invalid or expired invitation';
  end if;
  if invite.inviter_id = current_user_id then raise exception 'You cannot reject your own invitation'; end if;
  update public.invitations set status = 'rejected' where id = invite.id;
end;
$$;

revoke all on function public.create_pairing_invitation() from public;
revoke all on function public.accept_pairing_invitation(text) from public;
revoke all on function public.end_pairing() from public;
revoke all on function public.reject_pairing_invitation(text) from public;
grant execute on function public.create_pairing_invitation() to authenticated;
grant execute on function public.accept_pairing_invitation(text) to authenticated;
grant execute on function public.end_pairing() to authenticated;
grant execute on function public.reject_pairing_invitation(text) to authenticated;
