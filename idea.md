# NEARUS
## Complete Product Requirements Document (PRD) & Technical Development Specification

**Product:** NearUs  
**Tagline:** Always close. Always by choice.  
**Version:** 1.0  
**Platform:** Android-first, iOS-compatible  
**Architecture:** React Native + Expo + Kotlin Native Modules  
**Backend:** Supabase + PostgreSQL  
**Communication:** LiveKit / WebRTC

---

# 1. PRODUCT OVERVIEW

NearUs is a private two-person mobile application designed to connect two people throughout everyday life while providing emergency communication and safety coordination.

The product combines two experiences:

1. Together Mode — everyday emotional connection.
2. Emergency Mode — emergency assistance, location sharing and communication.

The application must prioritize privacy, consent, reliability, security and seamless user experience.

## Core philosophy

- Stay connected without forcing conversations.
- Share presence without creating surveillance.
- Make affection effortless.
- Make emergency communication accessible.
- Respect user control and privacy.
- Provide a consistent experience across Android and iOS.

## Product principle

Every permission must be transparent, understandable, purpose-specific and revocable.

---

# 2. PRODUCT OBJECTIVES

Primary objectives:

1. Establish secure private pairing between two accounts.
2. Enable mutual location sharing.
3. Provide simple one-tap emotional interactions.
4. Enable shared memories and relationship experiences.
5. Support voice and video communication.
6. Provide an emergency SOS workflow.
7. Integrate Android-native widgets.
8. Maintain a modern, premium interface.
9. Support reliable operation under common mobile operating conditions.
10. Protect sensitive user information.

---

# 3. APPLICATION MODULES

## MODULE 01 — Authentication

Features:

- Email registration.
- Email verification.
- Login and logout.
- Password reset.
- Secure session management.
- User profile creation.
- Profile photo.
- Display name.
- Device session management.

Future enhancement:
- Google Sign-In.
- Passkeys.

Acceptance criteria:
- Users can create independent accounts.
- Sessions persist securely.
- Unauthorized users cannot access private couple information.

## MODULE 02 — Couple Pairing

Features:

- Generate invitation code.
- Generate QR invitation.
- Share invitation link.
- Accept or reject invitation.
- Display pairing status.
- Unpair functionality.
- Pairing history.

Business rules:

- Both users must approve pairing.
- One active partner per account.
- Invitation codes must expire.
- Unpairing must immediately revoke shared access.
- Pairing must not automatically grant every sensitive permission.

## MODULE 03 — Together Home

The main dashboard should provide an overview of the relationship.

Display:

- Partner profile photo.
- Partner availability.
- Distance between users.
- Last location update.
- Latest heartbeat.
- Quick interaction buttons.
- Shared memories.
- Last met counter with rotating 10-second QR Meet-up confirmation and farewell ("Bye, take care").
- Emergency SOS access.

The interface should be minimal, responsive and visually consistent.

## MODULE 04 — Heartbeat / Thinking of You

This is one of the signature features.

Interactions:

- Thinking of you.
- Sending a hug.
- Sending a kiss.
- Good morning.
- Good night.
- Missing you.
- Custom affection messages.

Workflow:

1. User taps an interaction.
2. Application sends an authenticated backend request.
3. Backend verifies the active pairing.
4. Backend records the event.
5. Backend sends a push notification.
6. Partner receives the notification.

Example:

"Siva is thinking of you ❤️"

Requirements:

- No mandatory reply.
- Prevent notification spam.
- Provide quiet hours.
- Support notification preferences.
- Display delivery status accurately.
- Never claim a notification was read unless verified.

## MODULE 05 — Orbit / Location

Features:

- Mutual location sharing.
- Map interface.
- Distance calculation.
- Last updated timestamp.
- Sharing controls.
- Pause sharing.
- Sharing expiry.
- Location permission status.
- Battery and connectivity information when available.

Location principles:

- Location sharing must be explicitly enabled.
- Both users must understand when sharing is active.
- Display stale locations accurately.
- Do not imply continuous GPS updates when unavailable.
- Minimize location history.
- Unpairing must revoke access.

Android implementation:

- Expo Location for supported functionality.
- Kotlin integration where native lifecycle handling is necessary.
- Android foreground service for eligible active location-sharing sessions.
- Correct foreground service declarations.
- Runtime permission handling.
- Background location authorization where required.

iOS implementation:

- Core Location integration.
- Appropriate background location configuration.
- Respect iOS execution and permission limitations.

## MODULE 06 — Shared Memories

Features:

- Upload photos.
- Add captions.
- Save notes.
- Important dates.
- Anniversary countdown.
- Shared timeline.
- Delete shared content.

Security:

- Private storage.
- Authorized access only.
- Signed media URLs where appropriate.
- Explicit deletion controls.
- No public image URLs by default.

## MODULE 07 — Voice and Video

Features:

- Incoming call notification.
- Accept/reject.
- Voice call.
- Video call.
- Microphone mute.
- Camera toggle.
- End call.
- Connection status.

Technology:

- LiveKit React Native SDK.
- WebRTC media transport.
- Backend-issued short-lived access tokens.
- Secure room authorization.

Rules:

- Both participants must have appropriate permissions.
- Camera and microphone status must be visible.
- Calls must be explicitly initiated or accepted.
- Media must not be recorded automatically.

## MODULE 07B — Live Check-in & Quick Voice (Mutual Opt-in)

Replaces the `Settings` slot in the bottom navigation bar (`Settings` remains accessible from the Home top-right header gear icon).

Purpose:
Enable fast, warm, friction-light check-ins between two paired partners who have **both** explicitly enabled the corresponding permission toggles in Settings.

Features:

- **Camera Check-in (Front / Back)**: Request or join a visible live video check-in session (using LiveKit / WebRTC) with front/back camera switching.
- **Audio Check-in**: Request or join a visible live voice-only check-in session to hear what is happening together.
- **Push-to-Talk / Voice Drop**: Send a quick short voice note or speak inside an active, accepted Live session with instant mute/stop controls.
- **Mutual Settings Toggles**:
  - `live_camera_checkin_enabled` (default `false`) — allows incoming camera check-in requests and visible live view once both partners enable it.
  - `live_audio_checkin_enabled` (default `false`) — allows incoming audio check-in requests and visible live audio once both partners enable it.
  - `live_voice_drop_enabled` (default `false`) — allows quick voice drops / push-to-talk clips with clear notification & playback controls.
  - All three toggles are **per-user, mutual, explicit, and revocable anytime**.

Transparency & safety rules:

- Both partners must independently enable each toggle in Settings before the feature unlocks.
- Every active camera, microphone, or speaker session **must** display a clear visible in-app indicator, persistent Android foreground notification (when minimized), and an instant one-tap **Stop / End** button for the device owner.
- Respects Android and iOS runtime permissions and OS-level camera/microphone indicators — no hidden, covert, or unnotified activation, and no bypassing OS permission prompts.
- Unpairing immediately resets all three live check-in toggles to `false` and ends any active session.
- Media is never recorded or stored automatically.

---

## MODULE 08 — Emergency SOS

Emergency mode is a core safety feature.

### SOS activation

- Long-press emergency button.
- Confirmation or configurable accidental-trigger protection.
- Create emergency session.
- Display active emergency status.
- Notify partner and designated trusted contacts.

### Emergency information

- Latest authorized location.
- Location timestamp.
- Battery status where available.
- Network connectivity status.
- Emergency activation time.
- Emergency session status.

### Emergency communication

- Initiate a visible voice connection.
- Initiate a visible video connection.
- Use preconfigured emergency preferences.
- Clearly show camera and microphone activity.
- Allow the device owner to stop the session.

### Emergency escalation

- Notify selected contacts.
- Retry failed notification delivery.
- Show whether alerts were acknowledged.
- Provide emergency services calling shortcuts.
- Allow cancellation and safe-arrival confirmation.

### Emergency access agreement

Before an emergency, the user can configure:

- Which partner can receive emergency alerts.
- Which trusted contacts are notified.
- Whether location sharing is enabled.
- Emergency communication preferences.
- Emergency session duration.
- Permission revocation preferences.

IMPORTANT:

Advance consent does not override Android or iOS privacy controls. NearUs must not secretly activate another person's camera or microphone, bypass permission prompts, or remotely take unrestricted control of their device.

The application must not promise that background camera or microphone access can always begin automatically.

## MODULE 09 — Android Widgets

Use Kotlin and Jetpack Glance.

Widgets:

1. Orbit widget.
2. Heartbeat widget.
3. Partner photo widget.
4. Together counter.
5. Presence widget.

Requirements:

- Home-screen integration.
- Update when relevant events occur and the OS permits.
- Display last-update timestamps.
- Provide appropriate privacy settings.
- Support multiple widget sizes.
- Avoid exposing sensitive content on locked screens.

## MODULE 10 — Security Center

Features:

- Active devices.
- Login history.
- Permission dashboard.
- Location-sharing status.
- Emergency permissions.
- Active communication sessions.
- Revoke access.
- Unpair account.
- Delete account.
- Privacy controls.

Security requirements:

- TLS.
- Secure token storage.
- Database Row Level Security.
- Server-side authorization.
- Short-lived media tokens.
- Secure secrets management.
- Rate limiting.
- Audit logging for sensitive actions.
- Independent security testing before production.

Do not invent custom cryptographic protocols.

---

# 4. TECHNOLOGY STACK

## Mobile frontend

- React Native.
- Expo.
- TypeScript.
- Expo Router.
- React Native Reanimated.
- React Native Gesture Handler.
- Zustand.
- TanStack Query.
- Zod.

## Android native development

- Kotlin.
- Android SDK.
- Jetpack Glance.
- Android Foreground Services.
- Android WorkManager where appropriate.
- Android Notification APIs.
- Native permission management.
- Android Keystore.

## iOS native development

- Swift.
- WidgetKit.
- SwiftUI.
- Core Location.
- Keychain.

## Backend

- Supabase Auth.
- PostgreSQL.
- Supabase Realtime.
- Supabase Storage.
- Supabase Edge Functions.
- PostGIS.

## Communication

- LiveKit.
- WebRTC.
- FCM.
- APNs.

## Development tools

- Visual Studio Code.
- Android Studio.
- GitHub.
- Expo EAS.
- Gradle.
- Postman or Bruno.
- Sentry for crash reporting.

---

# 5. SYSTEM ARCHITECTURE

## Application architecture

React Native handles:

- User interface.
- Navigation.
- Authentication screens.
- Couple experience.
- Memories.
- Location presentation.
- Notifications.
- Application state.

Kotlin handles Android-specific functionality:

- Native location lifecycle.
- Foreground services.
- Android widgets.
- Native permission handling.
- Platform notification integration.
- Device lifecycle events.

Swift handles iOS-specific functionality:

- iOS widgets.
- Platform location integration.
- Native permission handling.
- Platform-specific capabilities.

## Backend architecture

Supabase handles:

- User identity.
- Couple relationships.
- Authorization.
- Database.
- Shared content.
- Realtime events.
- Storage.

Edge Functions handle:

- Heartbeat event processing.
- Push notification dispatch.
- Emergency session creation.
- Emergency notification escalation.
- LiveKit token generation.
- Access validation.

LiveKit handles:

- Voice sessions.
- Video sessions.
- Media transport.

## Architecture principle

The mobile interface must never be trusted as the only authorization layer. Every sensitive operation must be validated by the backend.

---

# 6. DATABASE DESIGN

Create these initial PostgreSQL tables.

1. profiles
2. couples
3. invitations
4. permissions
5. location_updates
6. heartbeat_events
7. memories
8. emergency_contacts
9. emergency_sessions
10. emergency_events
11. device_sessions
12. notification_preferences

Recommended fields:

### profiles
- id
- display_name
- avatar_url
- created_at
- updated_at

### couples
- id
- user_one
- user_two
- status
- created_at

### permissions
- id
- user_id
- partner_id
- location_enabled
- background_location_enabled
- emergency_location_enabled
- emergency_audio_preference
- emergency_video_preference
- live_camera_checkin_enabled
- live_audio_checkin_enabled
- live_voice_drop_enabled
- updated_at

### location_updates
- id
- user_id
- latitude
- longitude
- accuracy
- updated_at

### heartbeat_events
- id
- sender_id
- receiver_id
- event_type
- message
- created_at

### memories
- id
- couple_id
- uploaded_by
- media_path
- caption
- created_at

### emergency_sessions
- id
- activated_by
- status
- activation_level
- started_at
- acknowledged_at
- ended_at

### emergency_events
- id
- session_id
- event_type
- metadata
- created_at

### emergency_contacts
- id
- user_id
- contact_name
- contact_phone
- priority
- created_at

All private tables must have appropriate Row Level Security policies.

Do not expose another user's location, memories, emergency data or private profile information to an unauthorized account.

---

# 7. USER INTERFACE AND DESIGN SYSTEM

## Design direction

NearUs should look premium, modern, minimal and emotionally engaging.

Design inspiration:

- Apple: simplicity and polish.
- Linear: precision and clarity.
- Material 3: Android-native interaction.
- Notion: structured information.
- Stripe: professional design consistency.

## Colour palette

Primary background: #101817

Secondary background: #172522

Primary accent: #2DD4BF

Secondary accent: #0F766E

Primary text: #FFFFFF

Secondary text: #A8B8B3

Emergency accent: #D94A4A

Use colours consistently.

## Design principles

- Consistent 8-point spacing system.
- Clear typography hierarchy.
- Smooth transitions.
- Rounded cards.
- Minimal iconography.
- Responsive layouts.
- Proper dark theme.
- Light theme support.
- Native Android back navigation.
- Accessibility support.
- Dynamic text sizing.

## Main navigation

1. Home
2. Orbit
3. Center Heart Action (`Thinking of you`)
4. Connect
5. Live Check-in *(replaces Settings in bottom bar)*

`Settings` stays accessible from the top-right gear icon on Home, and `Memories` opens directly from the Home card. Emergency SOS remains accessible from Home without making the entire interface look like an emergency application.

---

# 8. PROJECT DIRECTORY

Recommended project structure:

NearUs/

app/
- _layout.tsx
- index.tsx
- (auth)/
- (tabs)/
- emergency/

src/
- components/
- features/
  - authentication/
  - pairing/
  - location/
  - heartbeat/
  - memories/
  - communication/
  - emergency/
- services/
- hooks/
- stores/
- theme/
- types/
- utils/

modules/
- nearus-location/
- nearus-emergency/
- nearus-widgets/
- nearus-permissions/
- nearus-communication/

supabase/
- migrations/
- functions/
- seed.sql

assets/
- icons/
- images/
- fonts/

android/
ios/
eas.json
app.json
package.json

Keep platform-specific code isolated behind TypeScript interfaces.

---

# 9. DEVELOPMENT ROADMAP

## Phase 1 — Foundation

- Initialize Expo application.
- Configure TypeScript.
- Configure navigation.
- Create design system.
- Set up Supabase.
- Authentication.
- Profile management.
- Couple pairing.

Deliverable: Two accounts can securely pair.

## Phase 2 — Together Mode

- Home dashboard.
- Heartbeat.
- Push notifications.
- Location sharing.
- Distance display.
- Shared memories.

Deliverable: Working couples application.

## Phase 3 — Emergency Foundation

- SOS activation.
- Emergency session lifecycle.
- Trusted contacts.
- Emergency location sharing.
- Notification retries.
- Emergency event tracking.
- Visible emergency audio/video workflow.

Deliverable: Tested emergency coordination MVP.

## Phase 4 — Native Android

- Kotlin modules.
- Foreground location service.
- Native permission manager.
- Jetpack Glance widgets.
- Android notification integration.
- Battery and connectivity status.

Deliverable: Android-native integrations.

## Phase 5 — Communication

- LiveKit integration.
- Voice calls.
- Video calls.
- Session authorization.
- Camera/microphone state.
- Connection recovery.

Deliverable: Working communication module.

## Phase 6 — Advanced UI

- Orbit animation.
- Custom widgets.
- Shared timeline.
- Together counter.
- Microinteractions.
- Advanced transitions.

Deliverable: Polished NearUs experience.

## Phase 7 — Security and Testing

- Database security review.
- Permission testing.
- Device testing.
- Battery testing.
- Network failure testing.
- Emergency scenario testing.
- Crash reporting.
- Performance optimization.

Deliverable: Production candidate.

---

# 10. QUALITY ASSURANCE

Test at minimum:

- Android 12 and later.
- Android 14 and later foreground service requirements.
- Current Android release.
- Different manufacturers.
- Low battery.
- Battery saver.
- Weak mobile network.
- Wi-Fi disconnection.
- App backgrounding.
- App termination.
- Location permission revocation.
- Camera permission revocation.
- Microphone permission revocation.
- Push notification failure.
- Account unpairing.
- Emergency cancellation.

Test on actual devices.

A working emulator does not establish emergency reliability.

---

# 11. ACCEPTANCE CRITERIA

The first production candidate must satisfy:

1. Two users can securely pair.
2. Private information remains accessible only to authorized users.
3. Heartbeat events reach the intended partner.
4. Location-sharing status is transparent.
5. Stale locations are clearly identified.
6. Users can revoke permissions.
7. SOS creates an emergency session.
8. Trusted contacts receive emergency alerts.
9. Emergency communication is visible and permission-compliant.
10. Widgets show accurate information.
11. Unpairing revokes shared access.
12. Account deletion removes or schedules deletion of applicable private data.
13. Critical actions are tested under network failure.
14. No hidden camera or microphone activation exists.

---

# 12. DEVELOPMENT PRIORITY

Recommended order:

P0: Authentication, pairing, security architecture.

P1: Together Mode, heartbeat, location.

P2: Emergency SOS and trusted contacts.

P3: Native Android modules and widgets.

P4: Voice and video.

P5: Advanced animation and customization.

Do not delay security architecture until the final phase.

---

# 13. FINAL TECHNICAL DECISION

Recommended implementation:

React Native + Expo + TypeScript for shared mobile application development.

Kotlin for Android-specific capabilities.

Swift for iOS-specific capabilities.

Supabase for backend services.

LiveKit for real-time audio/video.

Jetpack Glance for Android widgets.

WidgetKit for iOS widgets.

The application should be Android-first, with shared application logic and independently tested native integrations.

The most important product requirement is a seamless relationship experience combined with a transparent, consent-based emergency system.



# MASTER ENGINEERING PROMPT — BUILD NEARUS

Act as a Principal Mobile Software Architect, Senior React Native Engineer, Android Kotlin Engineer, Backend Engineer and UI/UX Designer.

You are responsible for developing a complete, production-oriented mobile application called **NearUs**.

Do not treat this as a demo application or a simple UI prototype. Build a maintainable, modular, secure application with real backend integration and native Android functionality.

## 1. PRODUCT DEFINITION

NearUs is a private two-person couples connection and emergency companion application.

Tagline: Always close. Always by choice.

It has two main experiences:

A. Together Mode:
- Private couple pairing.
- Thinking of You notifications.
- One-tap affection interactions.
- Mutual location sharing.
- Distance and presence.
- Shared memories.
- Voice and video communication.
- Android home-screen widgets.

B. Emergency Mode:
- SOS activation.
- Emergency location sharing.
- Trusted contact alerts.
- Battery and connectivity information.
- Visible emergency audio/video communication workflow.
- Emergency status and acknowledgement.
- Cancellation and safe-arrival confirmation.

Privacy, consent, reliability and security are mandatory product requirements.

## 2. REQUIRED TECHNOLOGY

Mobile:
- React Native.
- Expo.
- TypeScript.
- Expo Router.
- Expo Development Builds.

Android:
- Kotlin.
- Android SDK.
- Jetpack Glance.
- Foreground Services.
- WorkManager where appropriate.
- Android notification APIs.
- Android Keystore.

iOS:
- Swift.
- WidgetKit.
- SwiftUI.
- Core Location.

Backend:
- Supabase.
- PostgreSQL.
- Supabase Auth.
- Supabase Realtime.
- Supabase Storage.
- Supabase Edge Functions.
- PostGIS.

Communication:
- LiveKit React Native.
- WebRTC.

Application libraries:
- Zustand.
- TanStack Query.
- Zod.
- React Native Reanimated.
- React Native Gesture Handler.

## 3. ARCHITECTURE REQUIREMENTS

Use feature-based architecture.

Separate:
- UI components.
- Business logic.
- Backend services.
- Authentication.
- Location services.
- Notification services.
- Emergency services.
- Native Android modules.
- Native iOS integrations.

Do not place backend logic directly inside UI components.

Create TypeScript interfaces for native functionality.

Use dependency injection or service abstractions where appropriate.

Keep native platform implementations separate from shared application logic.

Do not use Expo Go as the primary environment for final development. Use custom Expo Development Builds.

Preserve native Android project configuration and native modules.

## 4. DESIGN REQUIREMENTS

Create a premium, modern and minimal interface.

Design references:
- Apple-level visual simplicity.
- Linear-level precision.
- Material 3 Android-native interaction.
- Stripe-level consistency.

Colour system:
- Background: #101817
- Secondary background: #172522
- Primary accent: #2DD4BF
- Secondary accent: #0F766E
- Text: #FFFFFF
- Secondary text: #A8B8B3
- Emergency: #D94A4A

Requirements:
- Dark theme first.
- Light theme support.
- Responsive design.
- Smooth transitions.
- Subtle haptic feedback.
- Clear typography.
- Consistent spacing.
- Accessible touch targets.
- Native Android back behaviour.
- Loading, empty and error states.
- Professional icons.
- No excessive gradients or unnecessary animation.

Create a reusable design system before building feature screens.

## 5. IMPLEMENTATION RULES

Do not generate the entire application in one unstructured response.

Work incrementally.

For each milestone:

1. Inspect the existing repository.
2. Explain the intended implementation.
3. Create the necessary files.
4. Implement complete functionality.
5. Add appropriate types.
6. Add error handling.
7. Add validation.
8. Add tests.
9. Verify imports and dependencies.
10. Explain how to run and test the implementation.

Never replace existing working functionality without understanding it.

Never invent API keys, credentials or backend configurations.

Use environment variables and provide an example environment file without real secrets.

Do not leave core functionality as fake buttons, mock API calls or placeholder screens.

If external configuration is required, identify exactly what the developer must configure.

## 6. ANDROID-NATIVE REQUIREMENTS

This application must work properly on real Android devices.

Implement Kotlin modules for functionality requiring direct Android integration.

Priority modules:

- NearUsLocation.
- NearUsEmergency.
- NearUsWidgets.
- NearUsPermissions.
- NearUsCommunication.

Use Expo Modules API where appropriate.

Location:
- Handle foreground location.
- Handle authorized background location.
- Use appropriate foreground service types.
- Show persistent notification where required.
- Handle permission revocation.
- Handle device restart and process lifecycle appropriately.
- Display last successful location update.
- Handle battery restrictions and connectivity loss.

Widgets:
- Implement native Jetpack Glance widgets.
- Orbit widget.
- Heartbeat widget.
- Partner photo widget.
- Together counter.
- Presence widget.

Permissions:
- Request permissions contextually.
- Explain permission purpose.
- Detect revoked permissions.
- Provide settings guidance.
- Never misrepresent active access.

Emergency:
- Build an emergency session state machine.
- Persist critical event state.
- Support notification retries.
- Prevent duplicate emergency activation.
- Support cancellation.
- Record acknowledgements.

Respect Android version-specific restrictions, including foreground service requirements and camera/microphone background execution restrictions.

Never attempt to bypass operating-system security.

## 7. PRIVACY AND SAFETY REQUIREMENTS

The application must never implement:
- Hidden camera activation.
- Hidden microphone activation.
- Covert recording.
- Secret tracking.
- Permission bypass.
- Unrestricted remote device control.

Advance consent may configure an emergency workflow, but does not override Android or iOS permission requirements.

Camera and microphone activity must be visible.

The device owner must be able to stop the session and revoke access.

Location sharing must be explicit and transparent.

Unpairing must revoke partner access.

## 8. BACKEND REQUIREMENTS

Create proper database migrations.

Implement:
- Profiles.
- Couples.
- Invitations.
- Permissions.
- Location updates.
- Heartbeat events.
- Memories.
- Emergency contacts.
- Emergency sessions.
- Emergency events.
- Device sessions.
- Notification preferences.

Enable Row Level Security.

Validate all sensitive actions server-side.

Use short-lived tokens for media sessions.

Never expose service-role credentials in mobile code.

Implement server-side notification dispatch.

Handle duplicate events and retries.

Minimize sensitive data retention.

## 9. DEVELOPMENT MILESTONES

Build in this order:

Milestone 1:
Project initialization, design system, navigation and authentication.

Milestone 2:
Couple pairing and profile management.

Milestone 3:
Together Mode and heartbeat notifications.

Milestone 4:
Location sharing and Orbit.

Milestone 5:
Emergency SOS and trusted contacts.

Milestone 6:
Kotlin Android modules and widgets.

Milestone 7:
LiveKit voice and video.

Milestone 8:
Memories and advanced features.

Milestone 9:
Security, testing and performance.

Do not start a later milestone until the current milestone is functional and tested.

## 10. TESTING

Provide:
- Unit tests.
- Integration tests.
- API tests.
- Database security tests.
- Native Android tests.
- Real-device location tests.
- Notification tests.
- Emergency workflow tests.

Test:
- Poor internet.
- Offline operation.
- App backgrounding.
- App termination.
- Battery saver.
- Permission revocation.
- Device restart.
- Unpairing.
- Emergency cancellation.
- Duplicate events.

Never claim emergency reliability without real-device testing.

## 11. DOCUMENTATION

Maintain:
- README.md.
- ARCHITECTURE.md.
- DATABASE.md.
- ANDROID_NATIVE.md.
- IOS_NATIVE.md.
- SECURITY.md.
- API.md.
- DEVELOPMENT_ROADMAP.md.

Document all native configuration requirements.

## 12. YOUR FIRST TASK

Do not attempt to build every feature immediately.

Start by:

1. Inspecting the repository.
2. Checking the installed Node.js, Expo and Android development environment.
3. Initializing the NearUs Expo TypeScript project if one does not exist.
4. Configuring Expo Router.
5. Creating the project architecture.
6. Creating the design tokens and reusable components.
7. Creating the Supabase integration layer.
8. Building the initial authentication screens.
9. Testing the app on an Android emulator or physical device.

At the end of each milestone, report:
- Files created.
- Files modified.
- Features implemented.
- Dependencies installed.
- Native configuration required.
- Tests completed.
- Known limitations.
- Next milestone.

Act as an engineering team that owns the correctness of the delivered code. Prioritize functional completeness, compatibility and maintainability over the number of files generated.