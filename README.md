# NearUs

NearUs is a private two person connection app built with Expo, React Native, TypeScript and Supabase.

## Current milestone

Together Mode and paired emergency workflows: authentication, pairing, affection messages, heartbeat push dispatch, foreground Orbit sharing, private memories, consent settings, and emergency session actions. Native calling, widgets, background location, and production validation remain open; see [FEATURE_STATUS.md](FEATURE_STATUS.md).

## Setup

1. Install Node.js 20 or later and Android Studio with an Android SDK and emulator (or connect a physical device).
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set the Supabase URL and publishable/anon key. Link the Expo project with EAS and set `EXPO_PUBLIC_EAS_PROJECT_ID` for push tokens. These are public client identifiers; never use the service role key in the app.
4. Apply every file in `supabase/migrations` in filename order, including `202612260002_app_workflows.sql`.
5. Configure Supabase Auth email confirmation and the `nearus://` redirect URL as needed.
6. Run `npx expo install --fix` to align native package versions, then `npm run android` for a development build.

For a quick SDK 52 Android preview, install the matching Android Expo Go build from [expo.dev/go for SDK 52](https://expo.dev/go?device=false&platform=android&sdkVersion=52), run `npm run start:go`, and scan the QR code. Keep the terminal open. Expo Go cannot test LiveKit native calls; use a custom development build for calls and production-like push testing. The current Expo Go from the Play Store may not match this older SDK.

## Environment

Only `EXPO_PUBLIC_*` client values are loaded into the mobile bundle. Server-only credentials belong in Supabase Edge Function secrets.

## Implemented workflows

- Email sign-up, verification prompt, sign-in, password reset, secure session storage, profile name edits, and account deletion.
- Pair by a 24-hour invitation code, share the code or app link, accept or decline, and unpair.
- Send six preset affection interactions or a custom note (240 character limit). The database caps each sender at ten messages per minute.
- Register/revoke push-enabled device sessions; dispatch heartbeat and emergency pushes; respect recipient heartbeat quiet hours and notification preferences; record Expo delivery tickets.
- Orbit provides opt-in foreground location sharing, last known coordinates, update age, distance, maps handoff, and separate emergency location/audio/video consent settings. It does not run background location tracking.
- Memories supports private photos and notes, optional dates, signed private image URLs, and author deletion.
- Emergency supports SOS/check-in creation, partner acknowledgement, cancellation, safe-arrival/resolved actions, a partner push attempt, and user-initiated trusted-contact SMS composer handoff.
- Settings controls heartbeat/emergency alerts and quiet hours, stores trusted contact details, lists/revokes push devices, and deletes an account.

## Not complete for production

Calls have a token Edge Function but no LiveKit mobile client, call session signaling, or incoming-call UX. Trusted contacts get a manual SMS composer handoff, not automatic alerts. Background location, Android/iOS widgets, battery/connectivity telemetry, login history, and security review are not implemented. Expo Go cannot exercise LiveKit native calls; use a development build. Emergency and push workflows need real device, two-account, network-failure, and provider tests. No app can guarantee delivery across disabled permissions, unavailable networks, or OS restrictions.

Push also requires an EAS project ID, matching Android/iOS push credentials, applied migrations, and deployed Edge Functions. A provider ticket means the provider accepted a request, not that a person saw it.

See [DATABASE.md](DATABASE.md) for backend tables, RPCs, privacy boundaries, and setup limits.
