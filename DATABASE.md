# NearUs database and backend

## Apply the schema

Run every SQL file in `supabase/migrations` in filename order against the intended Supabase project:

1. `202612250001_profiles.sql`
2. `202612250002_pairing.sql`
3. `202612250003_heartbeat.sql`
4. `202612250004_core_backend.sql`
5. `202612250005_push_delivery.sql`
6. `202612260001_remove_legacy_device_rpc.sql`
7. `202612260002_app_workflows.sql`
8. `202612260003_reliability_fixes.sql`
9. `202612260004_full_features.sql` (telemetry, background location consent, private `avatars` bucket, `call_sessions`, push retry/receipt columns, `security_events`, `get_pairing_history`, Realtime publication)

## Tables & Storage

- `profiles`: owner edits; active partner reads paired row. Private avatars live in the `avatars` bucket (5 MB limit, couple-scoped read, owner-folder write/delete).
- `couples`, `invitations`: pairing & invitation state. `end_pairing()` deletes `location_updates`, resets all `permissions` flags (including `background_location_enabled`), and ends active `call_sessions`.
- `heartbeat_events`: couple-scoped affection events with 10/min sender rate limit.
- `permissions`, `location_updates`: consent flags (`location_enabled`, `background_location_enabled`, emergency consents) + latest coordinates and optional `battery_level`, `battery_charging`, `network_type`, `network_connected`.
- `memories`: couple-scoped metadata + private `memories` bucket (10 MB limit).
- `call_sessions`: signaling rows (`ringing`, `active`, `declined`, `missed`, `ended`) restricted to active couple participants.
- `emergency_contacts`: owner-only trusted contacts (priority 1–10).
- `emergency_sessions`, `emergency_events`: SOS/check-in state & audit history.
- `notification_preferences`: owner-only preferences with validated timezone (`pg_timezone_names`).
- `device_sessions`: owner-visible push device registry.
- `notification_deliveries`: service-only push audit rows with `attempts`, `next_retry_at`, `receipt_status`, `last_receipt_checked_at`.
- `security_events`: owner-visible audit log (`sign_in`, `paired`, `unpaired`, `location_changed`, `background_location_changed`, `emergency_started`, `emergency_ended`, `device_revoked`, `avatar_updated`, `call_started`).

## Edge Functions

- `dispatch-notification` (`verify_jwt = true`) — dispatches `heartbeat`, `emergency`, and `call` pushes via Expo with 10s timeout, `default` / `emergency` channels, auto-revocation of `DeviceNotRegistered` tokens, and retry scheduling on transient errors.
- `retry-notifications` (`verify_jwt = false`, protected by `CRON_SECRET` or service-role token) — polls Expo receipts, revokes dead tokens, and retries transient failures (up to 3 attempts, 1m -> 5m -> 15m backoff).
- `livekit-token` (`verify_jwt = true`) — validates active couple (and optional `call_id` participant/status) and issues a 5-minute LiveKit JWT.
- `delete-account` (`verify_jwt = true`) — deletes Auth user (cascading DB rows) and removes associated `memories` and `avatars` Storage files in batches of 100.

## Validation

This workspace has no local PostgreSQL, Deno, or Supabase CLI, so migrations and Edge Functions have not been executed here. Run them on a disposable Supabase project first and test RLS with two accounts.
