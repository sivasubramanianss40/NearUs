# iOS native configuration

NearUs uses shared Expo/React Native code that compiles on iOS with `UIBackgroundModes: ["location"]` and explicit `NSCameraUsageDescription` / `NSMicrophoneUsageDescription` / `NSLocation*` strings configured in `app.json`.

## What requires macOS + Xcode

- **WidgetKit extension** (cannot be compiled or added safely in this Linux container without Xcode). To add a native iOS widget target:
  1. Run `npx expo prebuild --platform ios` on macOS.
  2. In Xcode, add a **Widget Extension** target (`NearUsWidgetExtension`) sharing an App Group (e.g. `group.app.nearus.mobile`) with the main app.
  3. Read `partnerName`, `lastTouch`, `distance`, `togetherText`, and `showDetails` from `UserDefaults(suiteName: "group.app.nearus.mobile")`.
  4. Render the same privacy-first layout (mask details when `showDetails == false`) and link taps to `nearus://`, `nearus://orbit`, and `nearus://widget-heartbeat?type=thinking_of_you`.
- **APNs push credentials** — Configure via `eas credentials` for push delivery on physical iPhones.
- **LiveKit WebRTC** — Same steps as [ANDROID_NATIVE.md](ANDROID_NATIVE.md), plus iOS `VoIP` / `audio` background mode only if adding CallKit.

Never bypass iOS permission prompts or background execution limits.
