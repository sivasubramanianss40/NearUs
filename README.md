# NearUs

NearUs is a private two-person connection and safety app built with Expo (SDK 52), React Native, TypeScript, Kotlin/Jetpack Glance, and Supabase.

## Setup

1. Install Node.js 20 or later and Android Studio with an Android SDK and emulator (or connect a physical device).
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` (and `EXPO_PUBLIC_EAS_PROJECT_ID` if overriding `app.json`). Never put service-role or LiveKit secrets in mobile env vars.
4. Apply every SQL migration in `supabase/migrations` in filename order, through `202612260004_full_features.sql`.
5. Deploy the Edge Functions:
   `supabase functions deploy dispatch-notification retry-notifications livekit-token delete-account`
6. Set Edge Function secrets:
   - `CRON_SECRET` for `retry-notifications` (schedule every 1–5 minutes via Supabase Cron / `pg_cron` sending `x-cron-secret`).
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` for `livekit-token`.
7. Build a custom Android dev/preview client (`eas build --profile development --platform android` or `npm run android`). Expo Go cannot run the Glance widgets, background location foreground service, or production FCM push.

## Implemented capabilities

- **Auth & Profiles** — Email sign-up/sign-in/reset, password toggle, secure session storage, invite forwarding across auth screens, display name, and private profile avatar upload/removal (`avatars` bucket).
- **Pairing** — 24-hour expiring hashed invite codes, deep links (`nearus://join?code=...`), **QR code generation & camera scanner**, accept/decline, unpair (clears locations, resets permissions, stops background sharing, ends calls), and pairing history.
- **Together Home & Heartbeat** — Partner avatar, days-together counter, 6 preset affections + custom 240-char note, 10/min DB rate limit, Realtime updates, haptics, and push notifications (`default` / `emergency` channels, quiet hours, cold-start tap routing, retry & receipt polling function).
- **Orbit & Telemetry** — Explicit foreground sharing, optional **background location via `expo-task-manager` + Android foreground service**, stale/accuracy badges, distance, Maps handoff, Realtime updates, and **battery %, charging state & network status**.
- **Memories** — Private photos (JPEG/PNG/WebP/HEIC up to 10 MB) and notes, calendar-date validation, editing, safe row-first deletion, signed URLs with fallback, author labels, and **upcoming anniversary countdowns**.
- **Voice & Video Calls** — `call_sessions` signaling table/RPCs, Realtime incoming-call banner, call push alerts, full call UI (`app/call/[id].tsx`) with explicit camera/mic permissions, mute/camera toggles, and `livekit-token` endpoint bound to `call_id`. (Requires native LiveKit SDK + server secrets for live two-way media; see [ANDROID_NATIVE.md](ANDROID_NATIVE.md).)
- **Emergency** — Hold-for-SOS with haptics, check-in, bounded foreground location update before alerting, battery/network display, partner acknowledge/cancel/resolve/safe-arrival, quick call buttons, and direct **Call / SMS** shortcuts (with last-location link) for trusted contacts.
- **Android Widgets** — Two Kotlin/Jetpack Glance widgets (`NearUs` heartbeat/presence & `NearUs Orbit` distance/together counter) with privacy toggle (off by default) and automatic clearing on sign-out, unpair, and account deletion.
- **Security Center** — Notification preferences, validated quiet hours/timezone, up to 10 trusted contacts, push device registry/revocation, security/login event log, pairing history, and full account deletion.

See [FEATURE_STATUS.md](FEATURE_STATUS.md), [DATABASE.md](DATABASE.md), [ANDROID_NATIVE.md](ANDROID_NATIVE.md), and [IOS_NATIVE.md](IOS_NATIVE.md) for details and remaining external/device steps.
