import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, Stack, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { answerCall, declineCall } from '@/services/calls';
import {
  closeCallOverlay,
  getActiveCallOverlay,
  openCallOverlay,
  subscribeCallOverlay,
  type ActiveCallOverlay,
} from '@/services/callOverlay';
import { CallOverlay } from '@/components/CallOverlay';
import { acknowledgeEmergency, endEmergency, startEmergency } from '@/services/emergency';
import {
  dispatchEmergencyNotification,
  dispatchSafetyReply,
  NOTIFICATION_ACTIONS,
  setupNotificationPresentation,
} from '@/services/notifications';
import {
  getPartnerFirstName,
  showQuickBarConfirmation,
  showQuickBarNotification,
  subscribeNativeQuickBarActions,
  syncQuickBarNotification,
} from '@/services/quickBar';
import { sendHeartbeat } from '@/services/pairing';
import { supabase } from '@/services/supabase';
import { readCachedAccount } from '@/services/sessionCache';
import { startCallRingtone, stopCallRingtone } from '@/services/callRingtone';
import { syncWidgetAuth } from '@/services/widget';
import { syncKeepScreenOn } from '@/services/keepAwake';
import {
  isDisguiseVisibleSync,
  isProtectMyLoveEnabledSync,
  isProtectMyLoveHydrated,
  loadProtectMyLoveState,
  relockProtectMyLove,
  subscribeProtectMyLove,
} from '@/services/protectMyLove';
import { CalculatorDisguise } from '@/components/CalculatorDisguise';
import { FirstOpenPermissionsModal } from '@/components/FirstOpenPermissionsModal';
import { markBuildUpdateNotified, notifyIfNewBuildAvailable } from '@/services/appUpdates';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import * as Notifications from 'expo-notifications';
import '@/services/backgroundLocation';
import { ensureLiveKitGlobals } from '@/services/livekit';
import { colors } from '@/theme/tokens';

ensureLiveKitGlobals();
import { AppAlertHost } from '@/components/AppAlertHost';
import { EmergencyCallAlert } from '@/components/EmergencyCallAlert';
import { ShakeSosPrompt } from '@/components/ShakeSosPrompt';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import { NearUsPreloader } from '@/components/ui/NearUsPreloader';
import { isBootReady, markBootReady, subscribeBootReady } from '@/services/bootState';
import { Alert } from '@/services/alert';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as { kind?: unknown; event_type?: unknown } | undefined;
    const kind = data?.kind;
    const bodyText = notification.request.content.body ?? '';
    const isEmergency = kind === 'emergency';
    const isQuickBar = kind === 'quick_bar';
    const isQuickBarConfirm = kind === 'quick_bar_confirm';
    const isMemoryOrDate = kind === 'heartbeat' && /^["“]?(Special date added|New memory added|New photo memory added)/i.test(bodyText);
    const isSilent =
      kind === 'app_update' ||
      kind === 'location_request' ||
      kind === 'bedtime_alert' ||
      kind === 'bedtime_need_partner' ||
      kind === 'safety_yes' ||
      kind === 'discreet' ||
      isMemoryOrDate;
    return {
      shouldShowAlert: true,
      shouldPlaySound: !isQuickBar && !isQuickBarConfirm && !isSilent,
      shouldSetBadge: isEmergency,
      priority: isEmergency
        ? Notifications.AndroidNotificationPriority.MAX
        : isQuickBar
          ? Notifications.AndroidNotificationPriority.LOW
          : isSilent
            ? Notifications.AndroidNotificationPriority.DEFAULT
            : Notifications.AndroidNotificationPriority.HIGH,
    };
  },
});

async function runQuickThinkingAction() {
  const name = await getPartnerFirstName();
  try {
    await sendHeartbeat('thinking_of_you');
    await showQuickBarNotification(`Thinking of you sent to ${name} ✓`);
    await showQuickBarConfirmation(`Sent to ${name}`, `Thinking of you was shared with ${name}.`);
  } catch {
    await showQuickBarNotification(`Could not send to ${name} — check connection.`);
    await showQuickBarConfirmation('Could not send', `Thinking of you could not be shared with ${name}.`);
  }
}

async function runQuickSosAction() {
  const name = await getPartnerFirstName();
  try {
    const { eventId } = await startEmergency('sos');
    if (eventId) void dispatchEmergencyNotification(eventId).catch(() => undefined);
    await showQuickBarNotification(`SOS alert sent to ${name}`);
    await showQuickBarConfirmation(`SOS sent to ${name}`, `Emergency alert was shared with ${name}.`);
  } catch {
    await showQuickBarNotification(`SOS opened — retry alert for ${name}`);
  }
  router.push('/emergency');
}

async function handleNotificationResponse(response: Notifications.NotificationResponse | null) {
  if (!response) return;
  const actionId = response.actionIdentifier;
  const data = response.notification.request.content.data;
  const kind = typeof data?.kind === 'string' ? data.kind : undefined;
  const callId = typeof data?.call_id === 'string' ? data.call_id : undefined;
  const sessionId = typeof data?.session_id === 'string' ? data.session_id : undefined;

  // Quick interactive actions directly from the notification shade
  const replyToKind = typeof data?.event_type === 'string' ? data.event_type : undefined;
  const replyToPreview = typeof data?.note_preview === 'string' ? data.note_preview : undefined;
  const replyContext = replyToKind || replyToPreview ? { replyToKind, replyToPreview } : undefined;
  if (actionId === NOTIFICATION_ACTIONS.sendHug) {
    await sendHeartbeat('hug', undefined, replyContext).catch(() => undefined);
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.replyMiss) {
    await sendHeartbeat('missing_you', undefined, replyContext).catch(() => undefined);
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.sendHeart) {
    await sendHeartbeat('thinking_of_you', undefined, replyContext).catch(() => undefined);
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.replyInline) {
    const text = response.userText?.trim();
    if (text) await sendHeartbeat('custom', text.slice(0, 240), replyContext).catch(() => undefined);
    return;
  }
  if ((actionId === NOTIFICATION_ACTIONS.declineCall || actionId === NOTIFICATION_ACTIONS.declineCheckin) && callId) {
    await declineCall(callId).catch(() => undefined);
    return;
  }
  if ((actionId === NOTIFICATION_ACTIONS.answerCall || actionId === NOTIFICATION_ACTIONS.allowCheckin) && callId) {
    await answerCall(callId).catch(() => undefined);
    openCallOverlay(callId);
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.safeYes && sessionId) {
    await Promise.allSettled([
      endEmergency(sessionId, 'resolved'),
      dispatchSafetyReply(sessionId, true),
    ]);
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.safeNo && sessionId) {
    await dispatchSafetyReply(sessionId, false).catch(() => undefined);
    router.push('/emergency');
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.ackEmergency) {
    if (sessionId) await acknowledgeEmergency(sessionId).catch(() => undefined);
    router.push('/emergency');
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.callPartner || actionId === NOTIFICATION_ACTIONS.openSos) {
    router.push('/emergency');
    return;
  }

  // Always-on quick bar actions
  if (actionId === NOTIFICATION_ACTIONS.quickThinking) {
    await runQuickThinkingAction();
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.quickTrack) {
    const name = await getPartnerFirstName();
    void showQuickBarNotification(`Tracking live with ${name}…`);
    router.push('/(tabs)/orbit');
    return;
  }
  if (actionId === NOTIFICATION_ACTIONS.quickSos) {
    await runQuickSosAction();
    return;
  }

  // Default tap routing
  if (kind === 'discreet') return;
  if (
    isProtectMyLoveEnabledSync()
    && kind !== 'emergency'
    && kind !== 'safety_check'
    && kind !== 'safety_no'
  ) {
    return;
  }
  if (kind === 'quick_bar') {
    void syncQuickBarNotification();
    router.push('/(tabs)');
    return;
  }
  if (kind === 'safety_check' && sessionId) {
    const sender = typeof data?.partner_name === 'string' && data.partner_name ? data.partner_name : 'Your partner';
    Alert.alert(
      'Are you safe?',
      `${sender} wants to confirm if you are safe right now.`,
      [
        {
          text: 'No, need help',
          style: 'destructive',
          onPress: () => {
            void dispatchSafetyReply(sessionId, false).catch(() => undefined);
            router.push('/emergency');
          },
        },
        {
          text: "Yes, I'm safe",
          onPress: () => {
            void Promise.allSettled([
              endEmergency(sessionId, 'resolved'),
              dispatchSafetyReply(sessionId, true),
            ]);
          },
        },
      ],
      { cancelable: true },
    );
    return;
  }
  if (kind === 'emergency' || kind === 'safety_no') router.push('/emergency');
  else if (kind === 'app_update') router.push('/(tabs)/settings');
  else if (kind === 'location_request') router.push('/(tabs)/orbit');
  else if (kind === 'call' && callId) openCallOverlay(callId);
  else if (kind === 'memory') router.push('/(tabs)/memories');
  else if (kind === 'heartbeat') {
    const bodyText = response.notification.request.content.body ?? '';
    if (/Special date added|New memory added|New photo memory added/i.test(bodyText)) {
      router.push('/(tabs)/memories');
    } else {
      router.push('/(tabs)');
    }
  }
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={ebStyles.root}>
      <View style={ebStyles.card}>
        <Text style={ebStyles.kicker}>NEARUS</Text>
        <Text style={ebStyles.title}>Something interrupted this screen</Text>
        <Text style={ebStyles.message} numberOfLines={6}>
          {error?.message || 'An unexpected error occurred while loading this screen.'}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void retry();
          }}
          style={ebStyles.primaryBtn}
        >
          <Text style={ebStyles.primaryText}>Try again</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            router.replace('/(auth)/sign-in');
          }}
          style={ebStyles.secondaryBtn}
        >
          <Text style={ebStyles.secondaryText}>Back to Sign in</Text>
        </Pressable>
      </View>
    </View>
  );
}

const ebStyles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    gap: 12,
  },
  kicker: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  title: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
  },
  message: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
  },
  primaryBtn: {
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    overflow: 'hidden',
  },
  primaryText: {
    color: '#061412',
    fontSize: 14.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryText: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '500',
  },
});

export default function RootLayout() {
  const pathname = usePathname();
  const [bootReady, setBootReady] = useState(() => isBootReady());
  const [showPreloader, setShowPreloader] = useState(() => !isBootReady());
  const [protectLoaded, setProtectLoaded] = useState(() => isProtectMyLoveHydrated());
  const [protectVisible, setProtectVisible] = useState(() => isDisguiseVisibleSync());
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallOverlay | null>(() => getActiveCallOverlay());
  const onEmergencyRoute = pathname.startsWith('/emergency');

  useEffect(() => subscribeCallOverlay(setActiveCall), []);

  useEffect(() => {
    const unsub = subscribeProtectMyLove((visible) => {
      setProtectVisible(visible);
      setProtectLoaded(true);
    });
    void loadProtectMyLoveState().then(() => {
      setProtectVisible(isDisguiseVisibleSync());
      setProtectLoaded(true);
    });
    // Re-lock to Calculator whenever user exits/backgrounds the app while Protect my love is ON.
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        relockProtectMyLove();
      }
    });
    return () => {
      unsub();
      appSub.remove();
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeBootReady((ready) => {
      if (ready) setBootReady(true);
    });
    // Safety cap so deep links or offline cold starts never stall on the preloader.
    const fallbackTimer = setTimeout(() => markBootReady(), 6500);
    return () => {
      unsub();
      clearTimeout(fallbackTimer);
    };
  }, []);

  useEffect(() => {
    void setupNotificationPresentation()
      .then(() => syncQuickBarNotification())
      .catch(() => undefined);
    void syncKeepScreenOn();
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) void handleNotificationResponse(response);
      })
      .catch(() => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener((response: Notifications.NotificationResponse) => {
      stopCallRingtone();
      void handleNotificationResponse(response);
    });
    const receivedSub = Notifications.addNotificationReceivedListener((notification: Notifications.Notification) => {
      const data = notification.request.content.data as { kind?: unknown; call_type?: unknown; version_code?: unknown } | undefined;
      if (data?.kind === 'app_update') {
        const parsedCode = Number.parseInt(String(data.version_code ?? ''), 10);
        if (Number.isFinite(parsedCode) && parsedCode > 0) {
          void markBuildUpdateNotified(parsedCode);
        }
      }
      if (
        !isProtectMyLoveEnabledSync() &&
        data?.kind === 'call' &&
        data.call_type !== 'camera_front' &&
        data.call_type !== 'camera_back' &&
        data.call_type !== 'audio_listen'
      ) {
        startCallRingtone();
      }
    });
    const unsubNativeBar = subscribeNativeQuickBarActions((action) => {
      if (action === 'thinking_of_you') void runQuickThinkingAction();
      else if (action === 'sos') void runQuickSosAction();
    });
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void syncQuickBarNotification();
        void syncKeepScreenOn();
      }
    });
    return () => {
      subscription.remove();
      receivedSub.remove();
      unsubNativeBar();
      appSub.remove();
    };
  }, []);

  // Keep native Android widgets + quick bar synced with the latest auth token
  // so buttons execute silently in the background without opening the app.
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const pushAuth = async (accessToken: string | null, refreshToken: string | null) => {
      if (!active) return;
      if (!accessToken) {
        await syncWidgetAuth(null);
        return;
      }
      const cached = await readCachedAccount().catch(() => null);
      if (active) await syncWidgetAuth(accessToken, cached?.partnerName ?? null, refreshToken);
    };
    void supabase.auth.getSession()
      .then(({ data }) => {
        if (active) setSessionUserId(data.session?.user?.id ?? null);
        return pushAuth(data.session?.access_token ?? null, data.session?.refresh_token ?? null);
      })
      .catch(() => undefined);
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setSessionUserId(session?.user?.id ?? null);
      void pushAuth(session?.access_token ?? null, session?.refresh_token ?? null);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let checking = false;
    let prompted = false;
    let lastCheckAt = 0;
    const checkForUpdate = async () => {
      if (!Updates.isEnabled || checking || prompted || Date.now() - lastCheckAt < 15 * 1000) return;
      checking = true;
      lastCheckAt = Date.now();
      try {
        const result = await Updates.checkForUpdateAsync();
        if (!active || !result.isAvailable) return;
        const downloaded = await Updates.fetchUpdateAsync();
        if (!active || !downloaded.isNew) return;
        prompted = true;
        Alert.alert(
          'A NearUs update is ready',
          'Downloaded and ready to apply. Restart now for the latest version?',
          [
            {
              text: 'Later',
              style: 'cancel',
              onPress: () => {
                // Allow reminding again on next foreground after a short pause.
                prompted = false;
                lastCheckAt = Date.now();
              },
            },
            {
              text: 'Restart now',
              onPress: () => {
                void Updates.reloadAsync().catch((error: unknown) => {
                  prompted = false;
                  console.warn('NearUs update reload failed', error);
                });
              },
            },
          ],
        );
      } catch (error) {
        console.warn('NearUs update check failed', error);
      } finally {
        checking = false;
      }
    };
    void checkForUpdate();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkForUpdate();
    });
    // Also check quietly every 60s while active so freshly pushed OTA updates appear immediately.
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void checkForUpdate();
    }, 60 * 1000);
    return () => {
      active = false;
      subscription.remove();
      clearInterval(interval);
    };
  }, []);

  // Notify once per newly seeded APK build in `public.app_releases` when signed in.
  useEffect(() => {
    if (!sessionUserId) return;
    let active = true;
    let checking = false;
    let lastCheckAt = 0;
    const checkBuildUpdate = async () => {
      if (!active || checking || Date.now() - lastCheckAt < 5 * 60 * 1000) return;
      checking = true;
      lastCheckAt = Date.now();
      try {
        await notifyIfNewBuildAvailable();
      } catch {
        // non-fatal
      } finally {
        checking = false;
      }
    };
    void checkBuildUpdate();
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkBuildUpdate();
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void checkBuildUpdate();
    }, 5 * 60 * 1000);
    return () => {
      active = false;
      appSub.remove();
      clearInterval(interval);
    };
  }, [sessionUserId]);

  return (
    <SafeAreaProvider style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
            animation: 'fade',
            animationDuration: 190,
            navigationBarColor: colors.background,
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(tabs)" options={{ animation: 'none', freezeOnBlur: false }} />
          <Stack.Screen name="meetup" options={{ animation: 'fade', contentStyle: { backgroundColor: colors.background } }} />
          <Stack.Screen name="notifications" options={{ animation: 'none', contentStyle: { backgroundColor: colors.background } }} />
          <Stack.Screen name="join" options={{ animation: 'fade' }} />
          <Stack.Screen
            name="widget-heartbeat"
            options={{
              presentation: 'card',
              animation: 'none',
              contentStyle: { backgroundColor: colors.background },
            }}
          />
          <Stack.Screen
            name="emergency/index"
            options={{
              presentation: 'card',
              animation: 'none',
              contentStyle: { backgroundColor: colors.background },
            }}
          />
          <Stack.Screen
            name="call/[id]"
            options={{
              // Keep (tabs) attached & painted underneath in ScreenStack.kt so
              // declining/ending a call never detaches or re-draws the tab tree.
              presentation: 'transparentModal',
              animation: 'none',
              freezeOnBlur: false,
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
        </Stack>
        <IncomingCallBanner />
        {activeCall ? (
          <CallOverlay
            key={activeCall.callId}
            callId={activeCall.callId}
            initialFacing={activeCall.facing}
            onClose={closeCallOverlay}
          />
        ) : null}
        {protectLoaded && protectVisible && !onEmergencyRoute ? (
          <CalculatorDisguise
            userId={sessionUserId}
            onUnlocked={() => setProtectVisible(false)}
          />
        ) : null}
        <EmergencyCallAlert />
        <ShakeSosPrompt />
        <FirstOpenPermissionsModal
          ready={Boolean(protectLoaded && !protectVisible && !showPreloader && sessionUserId)}
        />
        <AppAlertHost />
        {!protectLoaded ? (
          <View style={[StyleSheet.absoluteFillObject, { backgroundColor: colors.background }]} pointerEvents="none" />
        ) : null}
        {protectLoaded && !protectVisible && showPreloader ? (
          <NearUsPreloader
            ready={bootReady}
            minDurationMs={350}
            onHidden={() => setShowPreloader(false)}
          />
        ) : null}
      </View>
    </SafeAreaProvider>
  );
}
