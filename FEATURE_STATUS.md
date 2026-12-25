# NearUs feature audit

Status against `idea.md`, updated during the UX integration pass.

| PRD area | Status | Current behavior and remaining work |
| --- | --- | --- |
| Authentication | Partial | Email sign-up/sign-in/reset, session persistence, and account deletion are wired. Profile photos, login history, and live email/deep-link verification recovery need more work. |
| Pairing | Partial | Expiring code, share sheet/app link, accept, decline, and unpair work through Supabase. QR codes and pairing history are absent. |
| Together Home | Partial | Profile name, paired status, recent affection messages, and SOS entry are present. Partner photo, availability, and a polished overview dashboard are absent. |
| Heartbeat | Implemented with limits | Six preset actions and custom 240-character notes save through RPC; the database caps sends at ten per minute. Push is dispatched, preferences and quiet hours are checked, and Expo tickets are stored. Retrying failed deliveries and polling receipts are not implemented. |
| Orbit/location | Foreground MVP | Sharing is explicit and revocable, displays stale timestamps, calculates distance, and opens a map app. It updates while the app is active. There is no background service, history, battery/connectivity telemetry, or native lifecycle handling. |
| Memories | MVP | Private photo/note creation, optional date, signed image URL, and author deletion are wired. Editing, important-date reminders, anniversary countdown, and a polished timeline are absent. |
| Voice/video | Not implemented in mobile | A short-lived token Edge Function exists. There is no LiveKit native dependency, call signaling/session UI, incoming-call handling, or real call test. Requires a development build and LiveKit secrets. |
| Emergency | Paired-user MVP | Long-press SOS/check-in, partner push attempt, active session display, acknowledgement, cancel, resolve, and safe-arrival are wired. A trusted-contact button opens the device's SMS composer; automatic SMS/calls/retries, battery/network data, and visible call integration are absent. NearUs does not contact emergency services. |
| Android/iOS widgets | Not implemented | No native Android/iOS projects or widget extensions exist. Requires Kotlin/Glance and Swift/WidgetKit work, native builds, and device testing. |
| Security center | Partial | Notification preferences, quiet hours, trusted-contact records, push device list/revocation, and account deletion are present. Login history and Auth session revocation are absent. |
| Production QA | Not verified | Migrations, Edge Functions, push delivery, storage policies, two-account flows, and OS permission behavior have not been run against the live project or physical devices in this workspace. |

Do not describe NearUs as production-ready until the remaining native/provider work is implemented and tested on supported physical devices.
