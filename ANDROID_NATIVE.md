# Android native configuration

NearUs targets Android with Expo SDK 52 (New Architecture enabled), Jetpack Glance widgets, foreground-service background location, push channels, camera/microphone permissions, and battery/network telemetry.

## Included native modules & integrations

- **`modules/nearus-widget`** (Kotlin + Jetpack Glance 1.1.1):
  - `NearUsGlanceWidget` / `NearUsWidgetReceiver` — connection glance with one-tap `nearus://widget-heartbeat?type=...` deep links.
  - `NearUsOrbitWidget` / `NearUsOrbitWidgetReceiver` — Orbit distance, last-update freshness, and days-together counter, opening `nearus://orbit`.
  - Both respect the `showDetails` privacy toggle (off by default) and wipe all SharedPreferences keys via `NearUsWidgetModule.clear()` on sign-out, unpair, or account deletion.
- **Background location foreground service** (`src/services/backgroundLocation.ts`):
  - Uses `expo-task-manager` + `expo-location` with `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, and `FOREGROUND_SERVICE_LOCATION` declared in `app.json`.
  - Shows a persistent notification (`NearUs Orbit is sharing`) while active.
  - Samples `expo-battery` and `expo-network` telemetry alongside each location write.
- **Push notification channels** (`src/services/notifications.ts`):
  - `default` (HIGH importance) for heartbeats and calls.
  - `emergency` (MAX importance, vibration pattern, public lockscreen visibility) for SOS/check-in alerts.
- **Camera & microphone permissions** (`expo-camera`):
  - Used strictly for QR code scanning (`src/components/QrScannerModal.tsx`) and visible audio/video calls (`app/call/[id].tsx`). Never activated covertly.

## Build & test requirements

Expo Go cannot run the custom Glance widgets, background foreground service, or production FCM push. Build a custom dev or preview APK:

```bash
eas build --profile development --platform android
# or locally with Android Studio / SDK installed:
npm run android
```

## Optional: Two-way LiveKit WebRTC media

Call signaling, incoming-call banner, permissions, and the `livekit-token` Edge Function are ready. To enable live two-way audio/video streaming on Android:

1. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` as Supabase Edge Function secrets.
2. Install the compatible native LiveKit packages for your Expo SDK version (`@livekit/react-native`, `@livekit/react-native-webrtc`, `livekit-client`, `@livekit/react-native-expo-plugin`) and verify Gradle compilation on Android Studio or EAS Build.
3. Wire the `Room` connection inside `app/call/[id].tsx` using the token returned by `requestLiveKitToken(coupleId, callId)`.

## Device test checklist

- Test on Android 12, 14+, and battery-saver mode.
- Revoke location / background location / camera / microphone / notifications in OS Settings and verify NearUs reports the revocation accurately.
- Place both Glance widgets on the home screen, toggle "Show partner details on widget" off/on, send a heartbeat, unpair, and sign out to confirm state clears.
