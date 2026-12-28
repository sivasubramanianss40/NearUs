-- Adds discreet notification flag so Supabase Edge Functions can mask
-- non-emergency push copy ("You got a notification from NearUs") while
-- "Protect my love" (calculator disguise) is turned on for that user.
-- The secret calculator unlock number is NEVER uploaded — it stays hashed
-- locally in device SecureStore only.

alter table public.user_app_settings
  add column if not exists discreet_notifications boolean not null default false;
