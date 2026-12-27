-- Server-side Safety Check-in Timer (dead-man's switch).
-- Runs alongside local AsyncStorage timer so overdue timers still alert the partner
-- even when the sender's phone is locked, killed, or out of battery.

create table if not exists public.safety_timers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  couple_id uuid references public.couples(id) on delete set null,
  ends_at timestamptz not null,
  duration_minutes smallint not null check (duration_minutes between 1 and 240),
  escalated_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists safety_timers_due_idx
  on public.safety_timers (ends_at)
  where escalated_at is null;

alter table public.safety_timers enable row level security;

revoke all on table public.safety_timers from public, anon;
grant select, insert, update, delete on table public.safety_timers to authenticated;

drop policy if exists "safety_timers_owner_all" on public.safety_timers;
create policy "safety_timers_owner_all"
  on public.safety_timers
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
