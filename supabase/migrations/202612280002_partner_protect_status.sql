-- Lets a paired partner check ONLY whether their partner currently has
-- "Protect my love" (discreet_notifications) turned on, without exposing
-- any other settings columns.

create or replace function public.get_partner_protect_status()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  partner_uid uuid;
  is_on boolean;
begin
  if uid is null then
    return false;
  end if;

  select case when c.user_one = uid then c.user_two else c.user_one end
    into partner_uid
  from public.couples c
  where c.status = 'active'
    and (c.user_one = uid or c.user_two = uid)
  order by c.created_at desc
  limit 1;

  if partner_uid is null then
    return false;
  end if;

  select coalesce(s.discreet_notifications, false)
    into is_on
  from public.user_app_settings s
  where s.user_id = partner_uid;

  return coalesce(is_on, false);
end;
$$;

revoke all on function public.get_partner_protect_status() from public;
grant execute on function public.get_partner_protect_status() to authenticated;
