-- 1. Cloud-backed UI preferences so non-sensitive toggles restore automatically
--    even after a full uninstall & reinstall (E2EE key stays device-only in SecureStore).
create table if not exists public.user_app_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  quick_bar_enabled boolean not null default false,
  shake_sos_enabled boolean not null default true,
  keep_screen_on boolean not null default true,
  widget_details boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.user_app_settings enable row level security;

drop policy if exists "Users read own app settings" on public.user_app_settings;
create policy "Users read own app settings"
  on public.user_app_settings for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users insert own app settings" on public.user_app_settings;
create policy "Users insert own app settings"
  on public.user_app_settings for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users update own app settings" on public.user_app_settings;
create policy "Users update own app settings"
  on public.user_app_settings for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on public.user_app_settings to authenticated;
grant select, insert, update, delete on public.user_app_settings to service_role;

-- 2. In-app APK release metadata so Settings → "Check for updates" can detect
--    newly rebuilt EAS Android APKs and let users download & install over the
--    existing app (keeping all data, sign-in, and settings intact).
create table if not exists public.app_releases (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  platform text not null check (platform in ('android', 'ios')),
  version_name text not null check (char_length(version_name) between 1 and 32),
  version_code integer not null check (version_code > 0),
  apk_url text not null check (apk_url ~ '^https://'),
  release_notes text check (release_notes is null or char_length(release_notes) <= 500),
  created_at timestamptz not null default now(),
  unique (platform, version_code)
);

alter table public.app_releases enable row level security;

drop policy if exists "Authenticated read app releases" on public.app_releases;
create policy "Authenticated read app releases"
  on public.app_releases for select to authenticated
  using (true);

grant select on public.app_releases to authenticated;
grant select, insert, update, delete on public.app_releases to service_role;
