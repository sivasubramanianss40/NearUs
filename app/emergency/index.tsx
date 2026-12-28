import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import {
  acknowledgeEmergency,
  endEmergency,
  loadActiveEmergencies,
  startEmergency,
  type EmergencySession,
} from '@/services/emergency';
import { dispatchEmergencyNotification, dispatchSafetyCheck } from '@/services/notifications';
import { isEmergencyDndBypassGranted } from '@/services/emergencyAlarm';
import { EmergencySetupModal } from '@/components/EmergencySetupModal';
import { loadPairing } from '@/services/pairing';
import {
  loadSharedLocations,
  loadSharingPreferences,
  publishCurrentLocation,
  type LocationUpdate,
} from '@/services/location';
import {
  isBackgroundLocationRunning,
  startBackgroundLocationUpdates,
  stopBackgroundLocationUpdates,
} from '@/services/backgroundLocation';
import {
  clearSafetyTimer,
  extendSafetyTimer,
  formatCountdown,
  loadSafetyTimer,
  startSafetyTimer,
  type SafetyTimerState,
} from '@/services/safetyTimer';
import { formatRelativeTime, isLocationStale, withTimeout } from '@/utils/format';
import { resolveExactPlaceName } from '@/utils/geocode';
import { formatTelemetry } from '@/services/telemetry';
import { startCall } from '@/services/calls';
import { openCallOverlay } from '@/services/callOverlay';
import { logSecurityEvent } from '@/services/security';
import { updateNearUsEmergencyWidget } from '@/services/widget';
import { successHaptic, tapHaptic, warningHaptic } from '@/services/haptics';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import {
  EmergencySkeleton,
  HoldSosButton,
  ModernRefreshScroll,
  ScalePressable,
  StatusPill,
} from '@/components/ui/UiBundle';
import { colors, fontFamily, radius } from '@/theme/tokens';
import { Alert } from '@/services/alert';

type Contact = { id: string; contact_name: string; contact_phone: string };
type SosPushStatus = {
  state: 'sending' | 'sent' | 'retrying' | 'suppressed' | 'failed';
  detail?: string;
};

const SETTINGS_ROUTE = '/(tabs)/settings' as unknown as Href;
const TIMER_PRESETS = [15, 30, 45, 60] as const;
const CONTACTS_CACHE_KEY = (uid: string) => `nearus.cache.emergency-contacts.${uid}`;

export default function EmergencyScreen() {
  const { pushEventId: pushEventIdParam } = useLocalSearchParams<{ pushEventId?: string }>();
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('your partner');
  const [sessions, setSessions] = useState<EmergencySession[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [locations, setLocations] = useState<LocationUpdate[]>([]);
  const [timerState, setTimerState] = useState<SafetyTimerState | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dndGranted, setDndGranted] = useState<boolean | null>(null);
  const [showSosGuide, setShowSosGuide] = useState(false);
  const [pushStatus, setPushStatus] = useState<SosPushStatus | null>(null);
  const [safetyCheckSending, setSafetyCheckSending] = useState(false);
  const [gpsStreaming, setGpsStreaming] = useState(false);
  const escalatedTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const pendingPushEventIdRef = useRef<string | null>(null);
  const pushRetryInFlightRef = useRef(false);
  const sosBgStartedRef = useRef(false);
  const gpsStreamInFlightRef = useRef(false);

  // Instant first-frame hydration from local cache so SOS, timer, and contacts appear immediately.
  useEffect(() => {
    let active = true;
    void (async () => {
      const [savedTimer, cached] = await Promise.all([
        loadSafetyTimer(),
        readCachedAccount(),
      ]);
      if (!active) return;
      if (savedTimer) setTimerState(savedTimer);
      if (cached) {
        setUserId(cached.userId);
        setPartnerId(cached.partnerId);
        setPartnerName(cached.partnerName ?? 'your partner');
        try {
          const rawContacts = await AsyncStorage.getItem(CONTACTS_CACHE_KEY(cached.userId));
          if (rawContacts && active) {
            const parsed = JSON.parse(rawContacts) as Contact[];
            if (Array.isArray(parsed)) setContacts(parsed);
          }
        } catch {
          // Ignore cache read error.
        }
        hydratedRef.current = true;
        setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      if (Platform.OS === 'android') {
        void isEmergencyDndBypassGranted().then(setDndGranted).catch(() => undefined);
      }
      const savedTimer = await loadSafetyTimer();
      setTimerState(savedTimer);
      if (!supabase) { setLoading(false); setRefreshing(false); return; }
      const user = await resolveConnectedUser();
      if (!user) { setLoading(false); setRefreshing(false); return; }
      setUserId(user.id);

      // Fire independent network calls in parallel rather than waiting sequentially.
      const [pairing, rows, contactResult] = await Promise.all([
        loadPairing(user.id).catch(() => null),
        loadActiveEmergencies().catch(() => [] as EmergencySession[]),
        supabase.from('emergency_contacts').select('id,contact_name,contact_phone').eq('user_id', user.id).order('priority'),
      ]);

      const otherId = pairing ? (pairing.pairing.user_one === user.id ? pairing.pairing.user_two : pairing.pairing.user_one) : null;
      setPartnerId(otherId);
      setPartnerName(pairing?.partner.display_name ?? 'your partner');
      setSessions(rows.filter((row) => row.activated_by === user.id || row.activated_by === otherId));
      if (!contactResult.error) {
        const nextContacts = (contactResult.data ?? []) as Contact[];
        setContacts(nextContacts);
        void AsyncStorage.setItem(CONTACTS_CACHE_KEY(user.id), JSON.stringify(nextContacts)).catch(() => undefined);
      }
      setLoading(false);
      setRefreshing(false);

      if (otherId) {
        const locRows = await loadSharedLocations(user.id, otherId).catch(() => null);
        if (locRows) setLocations(locRows);
      } else {
        setLocations([]);
      }
    } catch (error) {
      if (!hydratedRef.current) {
        Alert.alert('Could not load emergency status', error instanceof Error ? error.message : 'Please try again.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]));

  useEffect(() => {
    if (!supabase || !userId) return;
    const channel = supabase
      .channel(uniqueChannelName(`emergency:${userId}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'emergency_sessions' }, () => {
        void refresh();
      })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [userId, refresh]);

  const attemptPushDelivery = useCallback(async (eventId: string, isRetry = false) => {
    if (pushRetryInFlightRef.current) return;
    pushRetryInFlightRef.current = true;
    setPushStatus({ state: isRetry ? 'retrying' : 'sending' });
    try {
      const delivery = await dispatchEmergencyNotification(eventId);
      if (delivery.sent && delivery.sent > 0) {
        pendingPushEventIdRef.current = null;
        setPushStatus({ state: 'sent' });
      } else if (delivery.suppressed === 'already_delivered') {
        pendingPushEventIdRef.current = null;
        setPushStatus({ state: 'sent' });
      } else if (delivery.suppressed === 'disabled') {
        pendingPushEventIdRef.current = null;
        setPushStatus({ state: 'suppressed', detail: 'Partner disabled emergency alerts.' });
      } else if (delivery.suppressed === 'no_registered_devices') {
        pendingPushEventIdRef.current = eventId;
        setPushStatus({ state: 'suppressed', detail: 'Partner has no registered push device.' });
      } else {
        pendingPushEventIdRef.current = eventId;
        setPushStatus({ state: 'failed', detail: 'Could not confirm push yet — retrying automatically.' });
      }
    } catch (error) {
      pendingPushEventIdRef.current = eventId;
      setPushStatus({
        state: 'failed',
        detail: error instanceof Error ? error.message : 'Network issue — retrying automatically.',
      });
    } finally {
      pushRetryInFlightRef.current = false;
    }
  }, []);

  // If Home long-press launched us with an in-flight SOS event ID, track & retry its push delivery.
  useEffect(() => {
    if (typeof pushEventIdParam === 'string' && pushEventIdParam.length > 0 && !pendingPushEventIdRef.current) {
      pendingPushEventIdRef.current = pushEventIdParam;
      void attemptPushDelivery(pushEventIdParam, true);
    }
  }, [pushEventIdParam, attemptPushDelivery]);

  const activate = useCallback(async (level: 'sos' | 'check_in', reason?: string) => {
    if (busy || !supabase) return;
    setBusy(true);
    warningHaptic();
    try {
      const { eventId } = await startEmergency(level);
      void logSecurityEvent('emergency_started', { level, ...(reason ? { reason } : {}) });
      void updateNearUsEmergencyWidget(level === 'sos' ? 'SOS active · tap to manage' : 'Check-in active · tap to manage').catch(() => undefined);

      // Fire partner push IMMEDIATELY in parallel with GPS so she never waits 6s for GPS before alerting him!
      const pushPromise = partnerId && eventId
        ? attemptPushDelivery(eventId, false)
        : Promise.resolve();

      let locationWarning: string | null = null;
      const { data: auth } = await supabase.auth.getUser();
      if (auth.user) {
        try {
          const consent = await loadSharingPreferences(auth.user.id);
          if (consent.emergency_location_enabled) {
            // Start background GPS streaming best-effort if not already active so locking the phone keeps updating.
            const alreadyRunning = await isBackgroundLocationRunning().catch(() => false);
            if (!alreadyRunning) {
              const bgRes = await startBackgroundLocationUpdates().catch(() => ({ started: false }));
              if (bgRes.started) sosBgStartedRef.current = true;
            }
            await withTimeout(publishCurrentLocation(), 6_000, 'Location timed out.');
          }
        } catch (error) {
          locationWarning = error instanceof Error ? error.message : 'Check location permission and network.';
        }
      }

      await pushPromise;
      await refresh();

      if (!partnerId) {
        Alert.alert('No partner is paired', 'Your emergency session is recorded. Call your trusted contact or 112 directly.');
      } else if (locationWarning) {
        Alert.alert('SOS is active', `Your partner alert is sent/retrying.\n\nLocation was not updated: ${locationWarning}`);
      }
    } catch (error) {
      Alert.alert('Could not activate', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }, [busy, partnerId, refresh, attemptPushDelivery]);

  // Live countdown ticker + auto-escalation if the safety timer expires.
  useEffect(() => {
    if (!timerState) return;
    setNowMs(Date.now());
    const interval = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= timerState.endsAt && escalatedTimerRef.current !== timerState.endsAt) {
        escalatedTimerRef.current = timerState.endsAt;
        void clearSafetyTimer().then(() => setTimerState(null));
        void activate('check_in', 'missed_safety_timer');
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [timerState, activate]);

  const handleStartTimer = async (minutes: number) => {
    tapHaptic();
    const next = await startSafetyTimer(minutes);
    escalatedTimerRef.current = null;
    setTimerState(next);
    setNowMs(Date.now());
    void updateNearUsEmergencyWidget(`Safety timer · ${minutes === 60 ? '1 hr' : `${minutes}m`} running`).catch(() => undefined);
    successHaptic();
  };

  const handleExtendTimer = async () => {
    tapHaptic();
    const next = await extendSafetyTimer(15);
    if (next) {
      escalatedTimerRef.current = null;
      setTimerState(next);
      setNowMs(Date.now());
    }
  };

  const handleSafeCancelTimer = async () => {
    tapHaptic();
    await clearSafetyTimer();
    escalatedTimerRef.current = null;
    setTimerState(null);
    void updateNearUsEmergencyWidget('Safety ready · tap anytime').catch(() => undefined);
    successHaptic();
  };

  function confirmStart(level: 'sos' | 'check_in') {
    const title = level === 'sos' ? 'Activate SOS?' : 'Send a check-in?';
    const message = level === 'sos'
      ? 'This creates an emergency session and alerts your partner. NearUs cannot call emergency services for you.'
      : 'This creates a check-in session and alerts your partner with your last authorized location.';
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: level === 'sos' ? 'Activate SOS' : 'Send check-in', style: level === 'sos' ? 'destructive' : 'default', onPress: () => void activate(level) },
    ]);
  }

  async function handleAskAreYouSafe(session: EmergencySession) {
    if (safetyCheckSending) return;
    tapHaptic();
    setSafetyCheckSending(true);
    try {
      const res = await dispatchSafetyCheck(session.id);
      if ((res?.sent ?? 0) > 0) {
        successHaptic();
        Alert.alert(
          'Safety check sent',
          `We asked ${partnerName}: “Are you safe?”. If they tap Yes, you’ll be notified they are safe now. If No, you’ll be alerted again immediately.`,
        );
      } else {
        Alert.alert(
          'Could not deliver safety check',
          res?.suppressed === 'no_registered_devices'
            ? `No active push device registered on ${partnerName}’s phone.`
            : 'Please try calling them directly right now.',
        );
      }
    } catch (error) {
      Alert.alert(
        'Could not send safety check',
        error instanceof Error ? error.message : 'Please try calling them directly.',
      );
    } finally {
      setSafetyCheckSending(false);
    }
  }

  async function acknowledge(session: EmergencySession) {
    if (busy) return;
    setBusy(true);
    try { await acknowledgeEmergency(session.id); await refresh(); }
    catch (error) { Alert.alert('Could not acknowledge', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function shareLocationSms(useTrustedRecipients = false) {
    tapHaptic();
    const ownLoc = locations.find((point) => point.user_id === userId);
    const activeOwn = sessions.some((session) => session.activated_by === userId);
    let placeSnippet = '';
    if (ownLoc) {
      // Cap geocoding at 900ms so Android Messages opens almost instantaneously even on weak data.
      const place = await withTimeout(resolveExactPlaceName(ownLoc), 900, '').catch(() => '');
      if (place) placeSnippet = `${place} — `;
    }
    const locLink = ownLoc
      ? `${placeSnippet}https://maps.google.com/?q=${ownLoc.latitude},${ownLoc.longitude} (updated ${formatRelativeTime(ownLoc.updated_at)})`
      : 'Location not available yet.';
    const messageText = activeOwn
      ? `EMERGENCY SOS from NearUs — I need help right now. My location: ${locLink}`
      : `Quick safety update from NearUs. My last location: ${locLink}`;
    const body = encodeURIComponent(messageText);
    const separator = Platform.OS === 'ios' ? '&' : '?';
    const recipientList = useTrustedRecipients && contacts.length > 0
      ? contacts.map((c) => c.contact_phone.replace(/[^\d+*#]/g, '')).filter(Boolean).join(Platform.OS === 'ios' ? ',' : ';')
      : '';
    try {
      await Linking.openURL(`sms:${recipientList}${separator}body=${body}`);
    } catch {
      if (recipientList) {
        await Linking.openURL(`sms:${separator}body=${body}`).catch(() => {
          Alert.alert('Could not open messages', 'Share your location from your messaging app.');
        });
      } else {
        Alert.alert('Could not open messages', 'Share your location from your messaging app.');
      }
    }
  }

  async function textContact(contact: Contact) {
    const activeOwnSession = sessions.some((session) => session.activated_by === userId);
    const ownLoc = locations.find((point) => point.user_id === userId);
    const locSnippet = ownLoc ? ` Last location: https://maps.google.com/?q=${ownLoc.latitude},${ownLoc.longitude}` : '';
    const body = encodeURIComponent(
      activeOwnSession
        ? `I need help. I started an emergency session in NearUs. Please contact me now.${locSnippet}`
        : `Can you check in with me? Please contact me when you can.${locSnippet}`,
    );
    const separator = Platform.OS === 'ios' ? '&' : '?';
    try { await Linking.openURL(`sms:${contact.contact_phone}${separator}body=${body}`); }
    catch (error) { Alert.alert('Could not open messages', error instanceof Error ? error.message : 'Use your messaging app.'); }
  }

  async function callContact(contact: Contact) {
    try { await Linking.openURL(`tel:${contact.contact_phone.replace(/[^\d+*#]/g, '')}`); }
    catch (error) { Alert.alert('Could not place call', error instanceof Error ? error.message : 'Dial them from your Phone app.'); }
  }

  function finish(session: EmergencySession, outcome: 'cancelled' | 'resolved' | 'safe_arrival') {
    const label = outcome === 'cancelled' ? 'Cancel session' : outcome === 'safe_arrival' ? 'Mark safe arrival' : 'Resolve session';
    Alert.alert(`${label}?`, 'This will close the active emergency session.', [
      { text: 'Keep active', style: 'cancel' },
      { text: label, onPress: async () => {
        setBusy(true);
        try {
          await endEmergency(session.id, outcome);
          pendingPushEventIdRef.current = null;
          setPushStatus(null);
          if (sosBgStartedRef.current) {
            sosBgStartedRef.current = false;
            void stopBackgroundLocationUpdates().catch(() => undefined);
          }
          void logSecurityEvent('emergency_ended', { outcome });
          void updateNearUsEmergencyWidget('Safety ready · tap anytime').catch(() => undefined);
          await refresh();
        }
        catch (error) { Alert.alert('Could not close session', error instanceof Error ? error.message : 'Please try again.'); }
        finally { setBusy(false); }
      } },
    ]);
  }

  const own = sessions.find((session) => session.activated_by === userId);
  const incoming = sessions.find((session) => session.activated_by === partnerId);
  const partnerLoc = locations.find((point) => point.user_id === partnerId);
  const ownLoc = locations.find((point) => point.user_id === userId);
  const ownSessionId = own?.id ?? null;

  // Live 10s GPS streaming while her own SOS / check-in is active (even if Orbit sharing was off).
  useEffect(() => {
    if (!ownSessionId || !userId || !supabase) {
      setGpsStreaming(false);
      return;
    }
    let active = true;
    const pushFix = async () => {
      if (!active || gpsStreamInFlightRef.current) return;
      gpsStreamInFlightRef.current = true;
      try {
        const consent = await loadSharingPreferences(userId).catch(() => null);
        if (!active || !consent?.emergency_location_enabled) {
          if (active) setGpsStreaming(false);
          return;
        }
        await withTimeout(publishCurrentLocation(), 6_000, 'Location timed out.');
        if (active) setGpsStreaming(true);
        if (active && partnerId) {
          const pts = await loadSharedLocations(userId, partnerId).catch(() => null);
          if (pts && active) setLocations(pts);
        }
      } catch {
        // Keep retrying silently on next tick.
      } finally {
        gpsStreamInFlightRef.current = false;
      }
    };
    void pushFix();
    const timer = setInterval(() => { void pushFix(); }, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ownSessionId, userId, partnerId]);

  // Auto-retry failed emergency push delivery every 8s while her own SOS stays active.
  useEffect(() => {
    if (!ownSessionId) return;
    const retry = () => {
      const evtId = pendingPushEventIdRef.current;
      if (evtId) void attemptPushDelivery(evtId, true);
    };
    const timer = setInterval(retry, 8_000);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') retry();
    });
    return () => {
      clearInterval(timer);
      appSub.remove();
    };
  }, [ownSessionId, attemptPushDelivery]);

  const remainingMs = timerState ? Math.max(0, timerState.endsAt - nowMs) : 0;
  const timerProgress = timerState
    ? Math.max(0, Math.min(1, remainingMs / (timerState.durationMinutes * 60_000)))
    : 0;

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingTop: Math.max(insets.top + 12, 22), paddingBottom: Math.max(insets.bottom + 24, 38) },
        ]}
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Minimal header */}
        <View style={styles.headerRow}>
          <View style={styles.flex}>
            <Text style={styles.kicker}>SAFETY CENTER</Text>
            <Text style={styles.title}>Emergency</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close emergency screen"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        {/* Compact emergency service shortcut */}
        <View style={styles.noticeCard}>
          <View style={styles.noticeRow}>
            <View style={styles.dangerIcon}>
              <Ionicons name="warning-outline" size={17} color={colors.dangerText} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.noticeTitle}>Local emergency (112)</Text>
              <Text style={styles.noticeSub}>Works over cellular even without data.</Text>
            </View>
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel="Call 112"
              onPress={() => void Linking.openURL('tel:112')}
              style={styles.call112Btn}
            >
              <Ionicons name="call" size={14} color={colors.dangerText} />
              <Text style={styles.call112Text}>Call</Text>
            </ScalePressable>
          </View>
        </View>

        {loading ? (
          <EmergencySkeleton />
        ) : (
          <View style={styles.stack}>
            {/* Incoming partner alert */}
            {incoming ? (
              <View style={[styles.card, styles.cardDanger]}>
                <View style={styles.activeHead}>
                  <Text style={styles.activeTitle}>{partnerName} needs you</Text>
                  <StatusPill label={incoming.activation_level === 'sos' ? 'SOS' : 'CHECK-IN'} tone="danger" pulse />
                </View>
                <Text style={styles.body}>
                  Started {formatRelativeTime(incoming.started_at)} ({new Date(incoming.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).
                </Text>
                {partnerLoc ? <EmergencyLocation point={partnerLoc} /> : null}
                <Text style={styles.meta}>
                  {incoming.acknowledged_at
                    ? `Acknowledged at ${new Date(incoming.acknowledged_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
                    : 'Tap below so they know you saw this.'}
                </Text>
                {!incoming.acknowledged_at ? (
                  <ScalePressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void acknowledge(incoming)}
                    containerStyle={styles.fullWidth}
                    style={styles.primaryBtn}
                  >
                    <Ionicons name="checkmark-circle-outline" size={17} color={colors.accent} />
                    <Text style={styles.primaryBtnText}>I see this · acknowledge</Text>
                  </ScalePressable>
                ) : null}
                <ScalePressable
                  accessibilityRole="button"
                  disabled={safetyCheckSending}
                  onPress={() => void handleAskAreYouSafe(incoming)}
                  containerStyle={styles.fullWidth}
                  style={styles.primaryBtn}
                >
                  <Ionicons name="shield-checkmark-outline" size={17} color={colors.accent} />
                  <Text style={styles.primaryBtnText}>
                    {safetyCheckSending ? 'Sending check…' : 'Are you safe?'}
                  </Text>
                </ScalePressable>
                {partnerId ? (
                  <View style={styles.rowGap}>
                    <ScalePressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => {
                        if (busy) return;
                        setBusy(true);
                        void startCall('audio')
                          .then((id) => openCallOverlay(id))
                          .catch((e) => Alert.alert('Could not start call', e instanceof Error ? e.message : 'Please try again.'))
                          .finally(() => setBusy(false));
                      }}
                      containerStyle={styles.flex}
                      style={styles.neutralBtn}
                    >
                      <Ionicons name="call-outline" size={16} color={colors.text} />
                      <Text style={styles.neutralBtnText}>Audio call</Text>
                    </ScalePressable>
                    <ScalePressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => {
                        if (busy) return;
                        setBusy(true);
                        void startCall('video')
                          .then((id) => openCallOverlay(id))
                          .catch((e) => Alert.alert('Could not start call', e instanceof Error ? e.message : 'Please try again.'))
                          .finally(() => setBusy(false));
                      }}
                      containerStyle={styles.flex}
                      style={styles.neutralBtn}
                    >
                      <Ionicons name="videocam-outline" size={16} color={colors.text} />
                      <Text style={styles.neutralBtnText}>Video call</Text>
                    </ScalePressable>
                  </View>
                ) : null}
                {incoming.activation_level === 'sos' ? (
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel="Call 112 emergency services"
                    onPress={() => void Linking.openURL('tel:112')}
                    containerStyle={styles.fullWidth}
                    style={styles.call112InlineBtn}
                  >
                    <Ionicons name="call" size={15} color="#FEE2E2" />
                    <Text style={styles.call112InlineText}>Call 112 emergency services</Text>
                  </ScalePressable>
                ) : null}
              </View>
            ) : null}

            {/* Active own SOS / check-in OR Hold SOS trigger */}
            {own ? (
              <View style={[styles.card, styles.cardDanger]}>
                <View style={styles.activeHead}>
                  <Text style={styles.activeTitle}>
                    {own.activation_level === 'sos' ? 'Your SOS is active' : 'Your check-in is active'}
                  </Text>
                  <StatusPill label="ACTIVE" tone="danger" pulse />
                </View>
                <Text style={styles.body}>
                  Started {formatRelativeTime(own.started_at)} ({new Date(own.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).
                </Text>

                {/* Live push delivery + GPS streaming confirmation */}
                <View style={styles.liveMetaRow}>
                  {pushStatus ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={!pendingPushEventIdRef.current}
                      onPress={() => {
                        if (pendingPushEventIdRef.current) void attemptPushDelivery(pendingPushEventIdRef.current, true);
                      }}
                      style={[
                        styles.liveChip,
                        pushStatus.state === 'sent' && styles.liveChipTeal,
                        (pushStatus.state === 'failed' || pushStatus.state === 'suppressed') && styles.liveChipWarn,
                      ]}
                    >
                      <Ionicons
                        name={
                          pushStatus.state === 'sent'
                            ? 'checkmark-circle'
                            : pushStatus.state === 'failed' || pushStatus.state === 'suppressed'
                              ? 'alert-circle'
                              : 'sync-outline'
                        }
                        size={13}
                        color={
                          pushStatus.state === 'sent'
                            ? colors.accent
                            : pushStatus.state === 'failed' || pushStatus.state === 'suppressed'
                              ? '#FCA5A5'
                              : colors.textMuted
                        }
                      />
                      <Text style={styles.liveChipText} numberOfLines={1}>
                        {pushStatus.state === 'sent'
                          ? `Alert sent to ${partnerName.split(' ')[0]}`
                          : pushStatus.state === 'retrying'
                            ? 'Retrying alert…'
                            : pushStatus.state === 'sending'
                              ? 'Sending alert…'
                              : pushStatus.detail ?? 'Tap to retry alert'}
                      </Text>
                    </Pressable>
                  ) : null}
                  {gpsStreaming ? (
                    <View style={[styles.liveChip, styles.liveChipTeal]}>
                      <Ionicons name="navigate" size={12} color={colors.accent} />
                      <Text style={styles.liveChipText}>Live GPS · 10s</Text>
                    </View>
                  ) : null}
                </View>

                {ownLoc ? <EmergencyLocation point={ownLoc} /> : null}
                <Text style={styles.meta}>
                  {own.acknowledged_at
                    ? `${partnerName} acknowledged at ${new Date(own.acknowledged_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
                    : 'Waiting for acknowledgement.'}
                </Text>
                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => void shareLocationSms(true)}
                  containerStyle={styles.fullWidth}
                  style={styles.neutralBtn}
                >
                  <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.accent} />
                  <Text style={styles.neutralBtnText}>
                    {contacts.length ? 'Send SOS SMS + Maps to contacts' : 'Send SOS SMS + Maps link'}
                  </Text>
                </ScalePressable>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => finish(own, 'safe_arrival')}
                  containerStyle={styles.fullWidth}
                  style={styles.primaryBtn}
                >
                  <Ionicons name="shield-checkmark-outline" size={17} color={colors.accent} />
                  <Text style={styles.primaryBtnText}>Mark safe arrival</Text>
                </ScalePressable>
                <View style={styles.rowGap}>
                  <ScalePressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => finish(own, 'cancelled')}
                    containerStyle={styles.flex}
                    style={styles.neutralBtn}
                  >
                    <Text style={styles.neutralBtnText}>Cancel</Text>
                  </ScalePressable>
                  <ScalePressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => finish(own, 'resolved')}
                    containerStyle={styles.flex}
                    style={styles.neutralBtn}
                  >
                    <Text style={styles.neutralBtnText}>Resolve</Text>
                  </ScalePressable>
                </View>
              </View>
            ) : (
              <View style={styles.stack}>
                {/* 0.7s hold already guards against pocket taps — trigger SOS directly without a second dialog */}
                <HoldSosButton disabled={busy} loading={busy} onTrigger={() => void activate('sos')} />
                <View style={styles.rowGap}>
                  <ScalePressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => confirmStart('check_in')}
                    containerStyle={styles.flex}
                    style={styles.neutralBtn}
                  >
                    <Ionicons name="hand-left-outline" size={16} color={colors.text} />
                    <Text style={styles.neutralBtnText} numberOfLines={1}>Calm check-in</Text>
                  </ScalePressable>
                  <ScalePressable
                    accessibilityRole="button"
                    onPress={() => void shareLocationSms(false)}
                    containerStyle={styles.flex}
                    style={styles.neutralBtn}
                  >
                    <Ionicons name="location-outline" size={16} color={colors.accent} />
                    <Text style={styles.neutralBtnText} numberOfLines={1}>SMS location</Text>
                  </ScalePressable>
                </View>
              </View>
            )}

            {/* Safety Check-in Timer */}
            <View style={styles.card}>
              <View style={styles.cardHeadRow}>
                <View style={styles.timerIcon}>
                  <Ionicons name="timer-outline" size={18} color={colors.accent} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>Safety check-in timer</Text>
                  <Text style={styles.meta}>
                    {timerState
                      ? 'Auto-sends a check-in with your last location if missed.'
                      : 'Set a timer before a solo walk or late ride.'}
                  </Text>
                </View>
              </View>

              {timerState ? (
                <View style={styles.timerActive}>
                  <Text style={styles.countdown}>{formatCountdown(remainingMs)}</Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${timerProgress * 100}%` }]} />
                  </View>
                  <View style={styles.rowGap}>
                    <ScalePressable
                      accessibilityRole="button"
                      onPress={() => void handleExtendTimer()}
                      containerStyle={styles.flex}
                      style={styles.neutralBtn}
                    >
                      <Text style={styles.neutralBtnText}>+15 min</Text>
                    </ScalePressable>
                    <ScalePressable
                      accessibilityRole="button"
                      onPress={() => void handleSafeCancelTimer()}
                      containerStyle={styles.flex}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="checkmark-outline" size={17} color={colors.accent} />
                      <Text style={styles.primaryBtnText}>I’m safe</Text>
                    </ScalePressable>
                  </View>
                </View>
              ) : (
                <View style={styles.presetRow}>
                  {TIMER_PRESETS.map((mins) => (
                    <ScalePressable
                      key={mins}
                      accessibilityRole="button"
                      onPress={() => void handleStartTimer(mins)}
                      containerStyle={styles.flex}
                      style={styles.presetPill}
                    >
                      <Text style={styles.presetText}>{mins === 60 ? '1 hr' : `${mins}m`}</Text>
                    </ScalePressable>
                  ))}
                </View>
              )}
            </View>

            {/* Android DND & lockscreen override card */}
            {Platform.OS === 'android' ? (
              <View style={styles.card}>
                <View style={styles.cardHeadRow}>
                  <View style={styles.flex}>
                    <Text style={styles.cardTitle}>Alerts over DND & mute</Text>
                    <Text style={styles.meta}>
                      {dndGranted === true
                        ? 'Override Do Not Disturb is active for SOS alerts.'
                        : dndGranted === false
                          ? 'Allow Override Do Not Disturb so SOS rings like a call even on silent.'
                          : 'Configure Emergency SOS channel & DND override (full bypass on installed APK).'}
                    </Text>
                  </View>
                  {dndGranted === true ? (
                    <StatusPill label="ON" tone="accent" />
                  ) : null}
                </View>
                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => { tapHaptic(); setShowSosGuide(true); }}
                  containerStyle={styles.fullWidth}
                  style={styles.neutralBtn}
                >
                  <Ionicons name="settings-outline" size={15} color={colors.accent} />
                  <Text style={styles.neutralBtnText}>See which toggles to turn on</Text>
                </ScalePressable>
              </View>
            ) : null}

            {/* Trusted Contacts */}
            <View style={styles.card}>
              <View style={styles.cardHeadRow}>
                <Text style={[styles.cardTitle, styles.flex]}>Trusted contacts</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(SETTINGS_ROUTE)}
                  hitSlop={10}
                >
                  <Text style={styles.manageLink}>Manage</Text>
                </Pressable>
              </View>

              {contacts.length ? (
                <View style={styles.contactList}>
                  {contacts.map((contact, idx) => (
                    <View
                      key={contact.id}
                      style={[styles.contactRow, idx === contacts.length - 1 && styles.contactRowLast]}
                    >
                      <View style={styles.flex}>
                        <Text style={styles.contactName} numberOfLines={1}>{contact.contact_name}</Text>
                        <Text style={styles.meta} numberOfLines={1}>{contact.contact_phone}</Text>
                      </View>
                      <ScalePressable
                        accessibilityRole="button"
                        accessibilityLabel={`Call ${contact.contact_name}`}
                        onPress={() => void callContact(contact)}
                        style={styles.contactAction}
                      >
                        <Ionicons name="call-outline" size={15} color={colors.accent} />
                        <Text style={styles.contactActionText}>Call</Text>
                      </ScalePressable>
                      <ScalePressable
                        accessibilityRole="button"
                        accessibilityLabel={`SMS ${contact.contact_name}`}
                        onPress={() => void textContact(contact)}
                        style={styles.contactActionNeutral}
                      >
                        <Ionicons name="chatbubble-outline" size={15} color="#DCE6E2" />
                        <Text style={styles.contactActionTextNeutral}>SMS</Text>
                      </ScalePressable>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.meta}>
                  Add family or close friends in Settings for one-tap Call & SMS shortcuts with your location.
                </Text>
              )}
            </View>
          </View>
        )}
      </ModernRefreshScroll>
      <EmergencySetupModal visible={showSosGuide} onClose={() => setShowSosGuide(false)} />
    </View>
  );
}

function EmergencyLocation({ point }: { point: LocationUpdate }) {
  const stale = isLocationStale(point.updated_at);
  const telemetry = formatTelemetry(point);
  const [place, setPlace] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void resolveExactPlaceName(point).then((name) => {
      if (active) setPlace(name);
    });
    return () => { active = false; };
  }, [point.latitude, point.longitude]);

  return (
    <View style={styles.locationBox}>
      <View style={styles.locHead}>
        <Text style={styles.locLabel}>Last location · {formatRelativeTime(point.updated_at)}</Text>
        <Text style={[styles.locState, !stale && styles.locStateLive]}>{stale ? 'Stale' : 'Recent'}</Text>
      </View>
      {place ? (
        <Text style={styles.locPlace} numberOfLines={2}>{place}</Text>
      ) : null}
      <Text style={styles.meta}>
        {point.latitude.toFixed(4)}, {point.longitude.toFixed(4)}
        {point.accuracy_meters != null ? `  ·  ±${Math.round(point.accuracy_meters)} m` : ''}
        {telemetry ? `  ·  ${telemetry}` : ''}
      </Text>
      <ScalePressable
        accessibilityRole="button"
        onPress={() => void Linking.openURL(`https://maps.google.com/?q=${point.latitude},${point.longitude}`)}
        containerStyle={styles.fullWidth}
        style={styles.neutralBtn}
      >
        <Ionicons name="map-outline" size={16} color={colors.accent} />
        <Text style={styles.neutralBtnText}>Open in Maps</Text>
      </ScalePressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  stack: { gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { alignSelf: 'stretch' },
  rowGap: { flexDirection: 'row', gap: 10, width: '100%' },

  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.6,
    marginTop: 2,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  noticeCard: {
    backgroundColor: colors.dangerSurface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  noticeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dangerIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(217, 74, 74, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticeTitle: { fontFamily: fontFamily.medium, color: colors.dangerText, fontSize: 14, fontWeight: '600' },
  noticeSub: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 12, marginTop: 1 },
  call112Btn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    backgroundColor: 'rgba(217, 74, 74, 0.22)',
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  call112Text: { fontFamily: fontFamily.medium, color: colors.dangerText, fontSize: 13, fontWeight: '600' },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    gap: 12,
  },
  cardDanger: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  cardHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  timerIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  activeTitle: { flex: 1, fontFamily: fontFamily.medium, color: colors.dangerText, fontSize: 17, fontWeight: '600' },
  cardTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 16, fontWeight: '600' },
  body: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 13.5, lineHeight: 19 },
  meta: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12, lineHeight: 16.5 },
  manageLink: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 13, fontWeight: '500' },

  primaryBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  neutralBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  neutralBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },

  presetRow: { flexDirection: 'row', gap: 8 },
  presetPill: {
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  presetText: { fontFamily: fontFamily.medium, color: '#DCE6E2', fontSize: 13.5, fontWeight: '500' },

  timerActive: { gap: 12, alignItems: 'center', paddingTop: 4 },
  countdown: {
    fontFamily: fontFamily.bold,
    color: colors.accent,
    fontSize: 36,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  progressTrack: {
    width: '100%',
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: colors.accent, borderRadius: 2 },

  locationBox: {
    backgroundColor: 'rgba(9, 16, 15, 0.55)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  locHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  locLabel: { flex: 1, fontFamily: fontFamily.medium, color: colors.text, fontSize: 13, fontWeight: '600' },
  locPlace: { fontFamily: fontFamily.medium, color: '#ECF4F1', fontSize: 13.5, lineHeight: 19 },
  locState: { fontFamily: fontFamily.medium, color: colors.textSubtle, fontSize: 11.5 },
  locStateLive: { color: colors.accent },

  contactList: { gap: 0 },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  contactRowLast: { borderBottomWidth: 0, paddingBottom: 2 },
  contactName: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 14.5, fontWeight: '600' },
  contactAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 44,
    paddingHorizontal: 13,
    borderRadius: 22,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    overflow: 'hidden',
  },
  contactActionText: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 12.5, fontWeight: '600' },
  contactActionNeutral: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 44,
    paddingHorizontal: 13,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  contactActionTextNeutral: { fontFamily: fontFamily.medium, color: '#DCE6E2', fontSize: 12.5, fontWeight: '500' },
  dndRow: { flexDirection: 'row', gap: 10 },
  liveMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  liveChipTeal: {
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderColor: 'rgba(45, 212, 191, 0.30)',
  },
  liveChipWarn: {
    backgroundColor: 'rgba(217, 74, 74, 0.18)',
    borderColor: 'rgba(248, 113, 113, 0.38)',
  },
  liveChipText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 11.5,
    fontWeight: '500',
  },
  call112InlineBtn: {
    width: '100%',
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(220, 38, 38, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    overflow: 'hidden',
  },
  call112InlineText: {
    fontFamily: fontFamily.medium,
    color: '#FEE2E2',
    fontSize: 13.5,
    fontWeight: '600',
  },
});
