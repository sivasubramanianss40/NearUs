# NearUs database and backend

## Apply the schema

Run every SQL file in `supabase/migrations` in filename order against the intended Supabase project. Do not run a later migration by itself. The latest migration adds custom affection messages, message rate limiting, and emergency-consent location writes.

## Tables and access

- `profiles`: owner edits; an active partner can read the paired profile row.
- `couples`, `invitations`: pairing and invitation state. Pairing changes use transactional RPCs.
- `heartbeat_events`: participants can read while paired; `send_heartbeat` validates the active couple, stores optional custom text, and limits a sender to ten events per minute.
- `permissions`, `location_updates`: owner-controlled sharing flags and one latest location per user. Partner reads require an active couple and the corresponding consent flag. Disabling location sharing deletes the stored latest location.
- `memories`: couple-scoped metadata with author controls. The private `memories` Storage bucket only permits active couple reads and owner-folder uploads.
- `emergency_contacts`: owner-only trusted contact records.
- `emergency_sessions`, `emergency_events`: session and audit state. Only the activator can cancel or resolve; the paired partner can acknowledge.
- `notification_preferences`: owner-only preferences, including quiet-hours configuration.
- `device_sessions`: owner-visible device registry with a revoke marker. This registry does not revoke a Supabase Auth token; Auth session revocation must be separately integrated.
- `notification_deliveries`: service-only audit rows for push attempts; clients cannot read them.

## RPC operations

`create_pairing_invitation`, `accept_pairing_invitation`, `reject_pairing_invitation`, `end_pairing`, `send_heartbeat`, `set_sharing_preferences`, `upsert_my_location`, `create_memory`, `start_emergency`, `acknowledge_emergency`, `end_emergency`, `upsert_notification_preferences`, `register_device`, and `revoke_device` validate the authenticated user in PostgreSQL. The client must call these as the signed-in user, never with a service-role key.

Two Supabase Edge Functions are included:

- `dispatch-notification` accepts a new heartbeat action (saves it through the authenticated RPC, then attempts push in the same Edge Function request), an existing heartbeat event, or an activated emergency event. It checks recipient preferences and quiet hours, sends to active Expo push tokens, and records provider tickets. Delivery retries and receipt polling still need implementation.
- `livekit-token` verifies an active couple and issues a short-lived room token for a paired call. LiveKit credentials must be configured as Supabase secrets. It does not initiate a call or activate a partner's microphone/camera.
- `delete-account` removes the account's private memory files and Auth user; database rows cascade through foreign keys.

Deploy with the Supabase CLI after login and linking the project: `supabase db push`, then deploy `dispatch-notification`, `delete-account`, and `livekit-token`. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` with `supabase secrets set`; never put those values in Expo variables or app code. Edge Function built-in Supabase URL/key/service-role environment values are supplied by Supabase.

## What needs external services or more integration

Background location, automated trusted-contact alerts (the app only opens a user-confirmed SMS composer), call signaling/client, push receipt polling/retries, and login history remain unimplemented. The app's emergency location update is a foreground best-effort action and requires explicit consent. Push and calls need physical-device testing. A database session row alone cannot start camera/microphone, read GPS, or contact emergency services.

## Validation

Run migrations on a disposable Supabase project first. Verify policies using two accounts and test pairing, unpairing, location consent on/off, storage isolation, and emergency participant access. This workspace has no local PostgreSQL or Supabase CLI, so the migration has not been executed here.
