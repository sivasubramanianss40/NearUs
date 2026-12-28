import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { acknowledgeEmergency, loadActiveEmergencies, type EmergencySession } from '@/services/emergency';
import { startEmergencyAlarmLoop, stopEmergencyAlarmLoop } from '@/services/emergencyAlarm';
import { loadSharedLocations, type LocationUpdate } from '@/services/location';
import { getAvatarUrl } from '@/services/profile';
import { startCall } from '@/services/calls';
import { openCallOverlay } from '@/services/callOverlay';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { successHaptic, tapHaptic, warningHaptic } from '@/services/haptics';
import { distanceKm, formatRelativeTime } from '@/utils/format';
import { resolveExactPlaceName } from '@/utils/geocode';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily } from '@/theme/tokens';

function formatElapsed(startedIso: string, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - new Date(startedIso).getTime()) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Full-screen call-style emergency alert takeover.
 * Triggers whenever your partner has an active SOS or urgent check-in session.
 * Loops alarm-stream audio (standalone Android APK bypasses DND/mute when granted)
 * + urgent vibration cadence until silenced, acknowledged, or ended.
 */
export function EmergencyCallAlert() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('Your partner');
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);
  const [activeAlert, setActiveAlert] = useState<EmergencySession | null>(null);
  const [silencedId, setSilencedId] = useState<string | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [locations, setLocations] = useState<LocationUpdate[]>([]);
  const [partnerPlace, setPartnerPlace] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;

  const syncAccount = useCallback(async () => {
    const cached = await readCachedAccount();
    if (cached) {
      setUserId(cached.userId);
      setPartnerId(cached.partnerId);
      if (cached.partnerName) setPartnerName(cached.partnerName);
      if (cached.partnerAvatarUrl) setPartnerPhoto(cached.partnerAvatarUrl);
    }
    if (!supabase) return;
    const user = await resolveConnectedUser().catch(() => null);
    if (!user) return;
    setUserId(user.id);
    const { data: sessionData } = await supabase
      .from('couples')
      .select('user_one,user_two')
      .eq('status', 'active')
      .or(`user_one.eq.${user.id},user_two.eq.${user.id}`)
      .maybeSingle();
    if (!sessionData) return;
    const pId = sessionData.user_one === user.id ? sessionData.user_two : sessionData.user_one;
    setPartnerId(pId);
    const { data: profile } = await supabase
      .from('profiles')
      .select('display_name,avatar_url')
      .eq('id', pId)
      .maybeSingle();
    if (profile?.display_name) setPartnerName(profile.display_name);
    if (profile?.avatar_url) {
      const av = await getAvatarUrl(profile.avatar_url).catch(() => null);
      if (av) setPartnerPhoto(av);
    }
  }, []);

  const checkActive = useCallback(async () => {
    if (!supabase || !partnerId || !userId) return;
    const rows = await loadActiveEmergencies().catch(() => [] as EmergencySession[]);
    const incoming = rows.find((r) => r.activated_by === partnerId && !r.acknowledged_at) ?? null;
    setActiveAlert(incoming);
    if (incoming) {
      const pts = await loadSharedLocations(userId, partnerId).catch(() => []);
      setLocations(pts);
    }
  }, [partnerId, userId]);

  useEffect(() => {
    void syncAccount();
    if (!supabase) return;
    const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setActiveAlert(null);
        setPartnerId(null);
        setUserId(null);
        stopEmergencyAlarmLoop();
      } else {
        void syncAccount();
      }
    });
    return () => authSub.subscription.unsubscribe();
  }, [syncAccount]);

  useEffect(() => {
    if (!supabase || !userId || !partnerId) return;
    void checkActive();

    const ch = supabase
      .channel(uniqueChannelName(`sos-call-alert:${userId}:${partnerId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'emergency_sessions', filter: `activated_by=eq.${partnerId}` },
        () => {
          void checkActive();
        },
      )
      .subscribe();

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkActive();
    });

    return () => {
      void supabase?.removeChannel(ch);
      appSub.remove();
    };
  }, [userId, partnerId, checkActive]);

  const isVisible = !!(activeAlert && activeAlert.id !== dismissedId);
  const isSilenced = !!(activeAlert && activeAlert.id === silencedId);

  // Alarm sound + vibration loop + elapsed clock + pulsing rings
  useEffect(() => {
    if (!isVisible) {
      stopEmergencyAlarmLoop();
      return;
    }

    if (!isSilenced) {
      warningHaptic();
      startEmergencyAlarmLoop();
    } else {
      stopEmergencyAlarmLoop();
    }

    const tick = setInterval(() => setNowMs(Date.now()), 1000);

    const makePulse = (anim: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(anim, {
            toValue: 1,
            duration: 1500,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
      );

    const p1 = makePulse(ring1, 0);
    const p2 = makePulse(ring2, 720);
    p1.start();
    p2.start();

    return () => {
      clearInterval(tick);
      p1.stop();
      p2.stop();
      stopEmergencyAlarmLoop();
    };
  }, [isVisible, isSilenced, ring1, ring2]);

  const partnerLoc = locations.find((p) => p.user_id === partnerId);
  const ownLoc = locations.find((p) => p.user_id === userId);

  useEffect(() => {
    if (!partnerLoc) { setPartnerPlace(null); return; }
    let active = true;
    void resolveExactPlaceName(partnerLoc).then((name) => {
      if (active) setPartnerPlace(name);
    });
    return () => { active = false; };
  }, [partnerLoc?.latitude, partnerLoc?.longitude]);

  if (!isVisible || !activeAlert) return null;

  const isSos = activeAlert.activation_level === 'sos';
  const dist = ownLoc && partnerLoc
    ? distanceKm(ownLoc.latitude, ownLoc.longitude, partnerLoc.latitude, partnerLoc.longitude)
    : null;
  const distLabel = dist !== null
    ? (dist < 1 ? `${Math.round(dist * 1000)} m away` : `${dist.toFixed(1)} km away`)
    : null;
  const firstName = partnerName.trim().split(' ')[0] || 'Partner';

  const onSilence = () => {
    tapHaptic();
    setSilencedId(activeAlert.id);
    stopEmergencyAlarmLoop();
  };

  const onRespond = async () => {
    if (busy) return;
    setBusy(true);
    stopEmergencyAlarmLoop();
    try {
      await acknowledgeEmergency(activeAlert.id);
      successHaptic();
      setDismissedId(activeAlert.id);
      setActiveAlert(null);
      router.push('/emergency');
    } catch {
      setDismissedId(activeAlert.id);
      router.push('/emergency');
    } finally {
      setBusy(false);
    }
  };

  const onCallPartner = async () => {
    if (busy || !partnerId) return;
    setBusy(true);
    stopEmergencyAlarmLoop();
    try {
      await acknowledgeEmergency(activeAlert.id).catch(() => undefined);
      const callId = await startCall('audio');
      setDismissedId(activeAlert.id);
      setActiveAlert(null);
      // Let Android finish dismissing this Modal Dialog window before presenting CallOverlay.
      requestAnimationFrame(() => {
        openCallOverlay(callId);
      });
    } catch {
      setDismissedId(activeAlert.id);
      router.push('/emergency');
    } finally {
      setBusy(false);
    }
  };

  const onCall112 = () => {
    stopEmergencyAlarmLoop();
    void Linking.openURL('tel:112');
  };

  const renderRing = (anim: Animated.Value) => (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.pulseRing,
        {
          borderColor: isSos ? '#EF4444' : colors.accent,
          opacity: anim.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.55, 0] }),
          transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.85] }) }],
        },
      ]}
    />
  );

  return (
    <Modal visible animationType="fade" transparent={false} statusBarTranslucent onRequestClose={onSilence}>
      <View style={styles.root}>
        {/* Deep atmospheric radial glow */}
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
          <Defs>
            <RadialGradient id="sosGlow" cx="50%" cy="38%" rx="68%" ry="46%">
              <Stop offset="0%" stopColor={isSos ? '#DC2626' : '#2DD4BF'} stopOpacity={isSos ? '0.36' : '0.22'} />
              <Stop offset="60%" stopColor="#12090B" stopOpacity="0.16" />
              <Stop offset="100%" stopColor="#090708" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#sosGlow)" />
        </Svg>

        <View
          style={[
            styles.container,
            {
              paddingTop: Math.max(insets.top + 28, 48),
              paddingBottom: Math.max(insets.bottom + 24, 34),
            },
          ]}
        >
          {/* Header badge */}
          <View style={styles.topBlock}>
            <View style={[styles.badge, isSos ? styles.badgeSos : styles.badgeCheckin]}>
              <View style={[styles.badgeDot, { backgroundColor: isSos ? '#F87171' : colors.accent }]} />
              <Text style={[styles.badgeText, { color: isSos ? '#FECACA' : colors.accent }]}>
                {isSos ? 'EMERGENCY SOS ALERT' : 'URGENT CHECK-IN'}
              </Text>
            </View>
            <Text style={styles.timer}>{formatElapsed(activeAlert.started_at, nowMs)}</Text>
          </View>

          {/* Pulsing Avatar */}
          <View style={styles.avatarStage}>
            {renderRing(ring1)}
            {renderRing(ring2)}
            <View style={[styles.avatarRing, isSos ? styles.avatarRingSos : styles.avatarRingCheckin]}>
              {partnerPhoto ? (
                <Image source={{ uri: partnerPhoto }} style={styles.avatarImg} />
              ) : (
                <View style={styles.avatarFallback}>
                  <Ionicons name={isSos ? 'warning' : 'shield-checkmark'} size={42} color={isSos ? '#FCA5A5' : colors.accent} />
                </View>
              )}
            </View>
          </View>

          {/* Copy */}
          <View style={styles.copyBlock}>
            <Text style={styles.title}>{firstName} needs help</Text>
            <Text style={styles.subtitle}>
              {isSos
                ? 'SOS was triggered right now. Respond immediately or call local emergency services.'
                : `${firstName} asked for an urgent check-in.`}
            </Text>

            {partnerLoc ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void Linking.openURL(`https://maps.google.com/?q=${partnerLoc.latitude},${partnerLoc.longitude}`)}
                style={styles.locPill}
              >
                <Ionicons name="navigate" size={14} color={isSos ? '#FCA5A5' : colors.accent} />
                <Text style={styles.locText} numberOfLines={2}>
                  {partnerPlace ? `${partnerPlace}\n` : ''}
                  {distLabel ? `${distLabel} · ` : ''}
                  Updated {formatRelativeTime(partnerLoc.updated_at)}
                </Text>
                <Ionicons name="open-outline" size={13} color={colors.textSubtle} />
              </Pressable>
            ) : null}
          </View>

          {/* Call-style action buttons */}
          <View style={styles.controlsWrap}>
            <View style={styles.primaryActions}>
              <View style={styles.actionCol}>
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel={isSilenced ? 'Alarm silenced' : 'Silence alarm'}
                  onPress={onSilence}
                  style={[styles.circleBtn, styles.silenceBtn, isSilenced && styles.silencedBtn]}
                >
                  <Ionicons
                    name={isSilenced ? 'volume-mute' : 'volume-high-outline'}
                    size={26}
                    color={colors.text}
                  />
                </ScalePressable>
                <Text style={styles.actionLabel}>{isSilenced ? 'Silenced' : 'Silence'}</Text>
              </View>

              <View style={styles.actionCol}>
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel="I am responding"
                  disabled={busy}
                  onPress={() => void onRespond()}
                  style={[styles.circleBtn, styles.respondBtn]}
                >
                  <Ionicons name="shield-checkmark" size={28} color="#061412" />
                </ScalePressable>
                <Text style={styles.actionLabel}>I’m on it</Text>
              </View>

              <View style={styles.actionCol}>
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${firstName}`}
                  disabled={busy}
                  onPress={() => void onCallPartner()}
                  style={[styles.circleBtn, styles.callBtn]}
                >
                  <Ionicons name="call" size={26} color="#061412" />
                </ScalePressable>
                <Text style={styles.actionLabel}>Call {firstName}</Text>
              </View>
            </View>

            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel="Call 112 emergency services"
              onPress={onCall112}
              containerStyle={styles.fullWidth}
              style={styles.call112Bar}
            >
              <Ionicons name="call" size={16} color="#FEE2E2" />
              <Text style={styles.call112Text}>Call 112 Emergency Services</Text>
            </ScalePressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0A0708',
  },
  container: {
    flex: 1,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topBlock: {
    alignItems: 'center',
    gap: 10,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeSos: {
    backgroundColor: 'rgba(220, 38, 38, 0.18)',
    borderColor: 'rgba(248, 113, 113, 0.42)',
  },
  badgeCheckin: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  badgeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  badgeText: {
    fontFamily: fontFamily.bold,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  timer: {
    fontFamily: fontFamily.medium,
    color: 'rgba(255,255,255,0.68)',
    fontSize: 15,
    letterSpacing: 1.2,
    fontVariant: ['tabular-nums'],
  },
  avatarStage: {
    width: 170,
    height: 170,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 128,
    height: 128,
    borderRadius: 64,
    borderWidth: 2,
  },
  avatarRing: {
    width: 128,
    height: 128,
    borderRadius: 64,
    padding: 4,
    borderWidth: 2,
    overflow: 'hidden',
    backgroundColor: '#150C0D',
  },
  avatarRingSos: {
    borderColor: 'rgba(248, 113, 113, 0.85)',
  },
  avatarRingCheckin: {
    borderColor: colors.accent,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 60,
  },
  avatarFallback: {
    flex: 1,
    borderRadius: 60,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1A1012',
  },
  copyBlock: {
    alignItems: 'center',
    gap: 10,
    maxWidth: 320,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.6,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: 'rgba(255,255,255,0.72)',
    fontSize: 14.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  locPill: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  locText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12.5,
    fontWeight: '500',
  },
  controlsWrap: {
    width: '100%',
    maxWidth: 360,
    gap: 22,
  },
  primaryActions: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-around',
  },
  actionCol: {
    alignItems: 'center',
    gap: 10,
    width: 92,
  },
  circleBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  silenceBtn: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  silencedBtn: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    opacity: 0.72,
  },
  respondBtn: {
    backgroundColor: colors.accent,
  },
  callBtn: {
    backgroundColor: '#4ADE80',
  },
  actionLabel: {
    fontFamily: fontFamily.medium,
    color: 'rgba(255,255,255,0.88)',
    fontSize: 12.5,
    fontWeight: '500',
    textAlign: 'center',
  },
  fullWidth: {
    width: '100%',
    alignSelf: 'stretch',
  },
  call112Bar: {
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(220, 38, 38, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  call112Text: {
    fontFamily: fontFamily.medium,
    color: '#FEE2E2',
    fontSize: 14,
    fontWeight: '600',
  },
});
