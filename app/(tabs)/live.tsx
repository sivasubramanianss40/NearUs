import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, InteractionManager, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { describeHeartbeatDelivery, loadPairing, sendHeartbeat } from '@/services/pairing';
import { startCall, type CallType } from '@/services/calls';
import { openCallOverlay, subscribeCallOverlay } from '@/services/callOverlay';
import {
  defaultLiveCheckinPreferences,
  loadMutualLiveCheckinState,
  type MutualLiveCheckinState,
} from '@/services/liveCheckin';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { errorHaptic, successHaptic, tapHaptic } from '@/services/haptics';
import { ModernRefreshScroll, ScalePressable } from '@/components/ui/UiBundle';
import { Alert } from '@/services/alert';
import { colors, fontFamily, radius } from '@/theme/tokens';

const CONNECT_ROUTE = '/(tabs)/connect' as unknown as Href;
const SETTINGS_ROUTE = '/(tabs)/settings' as unknown as Href;

const QUICK_VOICE_PINGS = [
  { id: 'talk', label: 'Can we talk?', text: 'Can we talk for a minute?' },
  { id: 'hear', label: 'Miss your voice', text: 'I miss your voice right now.' },
  { id: 'free', label: 'Call when free', text: 'Call me whenever you are free.' },
] as const;

const emptyState: MutualLiveCheckinState = {
  mine: defaultLiveCheckinPreferences,
  partner: null,
  mutualCamera: false,
  mutualAudio: false,
  mutualVoice: false,
};

export default function LiveScreen() {
  const insets = useSafeAreaInsets();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const [userId, setUserId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState<string>('your partner');
  const [hydrated, setHydrated] = useState(false);
  const [liveState, setLiveState] = useState<MutualLiveCheckinState>(emptyState);
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [sentPingId, setSentPingId] = useState<string | null>(null);
  const [sendingPingId, setSendingPingId] = useState<string | null>(null);
  const [failedPingId, setFailedPingId] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'ok' | 'warn' | 'sending'>('ok');
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentPingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'warn' | 'sending' = 'ok', sticky = false) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastTone(tone);
    setToastText(text);
    Animated.timing(toastOpacity, { toValue: 1, duration: 130, useNativeDriver: true }).start();
    if (!sticky) {
      toastTimerRef.current = setTimeout(() => {
        Animated.timing(toastOpacity, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => {
          setToastText(null);
        });
      }, 2600);
    }
  }, [toastOpacity]);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (sentPingTimerRef.current) clearTimeout(sentPingTimerRef.current);
  }, []);

  const firstNamePartner = partnerName.trim().split(' ')[0] || 'your partner';

  const resolveCachedPartnerId = (cached: Awaited<ReturnType<typeof readCachedAccount>>) => {
    if (!cached) return null;
    if (cached.partnerId) return cached.partnerId;
    if (cached.pairing) {
      return cached.pairing.user_one === cached.userId
        ? cached.pairing.user_two
        : cached.pairing.user_one;
    }
    return null;
  };

  // Pre-hydrate immediately on mount (live tab is pre-mounted) so "Pair first" never flashes.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const cached = await readCachedAccount();
        if (!active || !cached) return;
        setUserId(cached.userId);
        const pId = resolveCachedPartnerId(cached);
        if (pId) {
          setPartnerId(pId);
          setPartnerName(cached.partnerName ?? 'your partner');
        }
        const local = await loadMutualLiveCheckinState(cached.userId, pId).catch(() => null);
        if (active && local) setLiveState(local);
      } finally {
        if (active) setHydrated(true);
      }
    })();
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const cached = await readCachedAccount();
      const cachedPartnerId = resolveCachedPartnerId(cached);
      if (cached && cachedPartnerId) {
        setPartnerId(cachedPartnerId);
        setPartnerName(cached.partnerName ?? 'your partner');
        const local = await loadMutualLiveCheckinState(cached.userId, cachedPartnerId).catch(() => null);
        if (local) setLiveState(local);
      }

      if (!supabase) return;
      const user = await resolveConnectedUser();
      if (!user) return;
      setUserId(user.id);
      // Only overwrite partnerId when loadPairing succeeds; keep cached state on network errors.
      try {
        const pairing = await loadPairing(user.id);
        const pId = pairing
          ? (pairing.pairing.user_one === user.id ? pairing.pairing.user_two : pairing.pairing.user_one)
          : null;
        setPartnerId(pId);
        setPartnerName(pairing?.partner.display_name ?? 'your partner');
        const state = await loadMutualLiveCheckinState(user.id, pId).catch(() => null);
        if (state) setLiveState(state);
      } catch {
        // Keep existing cached partnerId & liveState during transient network errors.
      }
    } finally {
      setHydrated(true);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      const task = InteractionManager.runAfterInteractions(() => {
        void refresh();
      });
      return () => {
        task.cancel();
        // Release local camera preview immediately when leaving the tab.
        setPreviewOpen(false);
      };
    }, [refresh]),
  );

  // Also release local camera preview immediately if any call overlay opens
  // while the user is on the Live tab (e.g. answering an incoming video call).
  useEffect(() => {
    return subscribeCallOverlay((active) => {
      if (active) setPreviewOpen(false);
    });
  }, []);

  // Live-update mutual opt-in badges the instant either partner toggles Settings.
  useEffect(() => {
    if (!supabase || !userId || !partnerId) return;
    const ch = supabase
      .channel(uniqueChannelName(`live-perms:${userId}:${partnerId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'permissions', filter: `user_id=eq.${partnerId}` },
        () => {
          void loadMutualLiveCheckinState(userId, partnerId)
            .then(setLiveState)
            .catch(() => undefined);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'permissions', filter: `user_id=eq.${userId}` },
        () => {
          void loadMutualLiveCheckinState(userId, partnerId)
            .then(setLiveState)
            .catch(() => undefined);
        },
      )
      .subscribe();
    return () => {
      void supabase?.removeChannel(ch);
    };
  }, [userId, partnerId]);

  const handleTogglePreview = async () => {
    tapHaptic();
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    if (!cameraPermission?.granted) {
      const result = await requestCameraPermission();
      if (!result.granted) {
        Alert.alert('Camera permission needed', 'Allow camera access to preview your front or back camera before checking in.');
        return;
      }
    }
    setPreviewOpen(true);
  };

  const handleStartCheckin = async (type: CallType) => {
    if (!partnerId) {
      router.push(CONNECT_ROUTE);
      return;
    }
    const isCamReq = type === 'video' || type === 'camera_front' || type === 'camera_back';
    const mineEnabled = isCamReq
      ? liveState.mine.live_camera_checkin_enabled
      : liveState.mine.live_audio_checkin_enabled;
    if (!mineEnabled) {
      Alert.alert(
        isCamReq ? 'Enable camera check-in' : 'Enable audio check-in',
        'Turn on this permission in Settings first. Both partners must opt in before starting live check-ins.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => router.push(SETTINGS_ROUTE) },
        ],
      );
      return;
    }
    const partnerExplicitlyOff = liveState.partner !== null && (
      isCamReq
        ? !liveState.partner.live_camera_checkin_enabled
        : !liveState.partner.live_audio_checkin_enabled
    );
    if (partnerExplicitlyOff) {
      Alert.alert(
        `Waiting on ${firstNamePartner}`,
        `Ask ${firstNamePartner} to turn on ${isCamReq ? 'Camera check-in' : 'Audio check-in'} in Settings so both of you have opted in.`,
      );
      return;
    }
    tapHaptic();
    setBusyAction(type);
    try {
      const wasPreviewOpen = previewOpen;
      setPreviewOpen(false);
      if (isCamReq && wasPreviewOpen) {
        // Let Android cleanly release the inline CameraView before /call opens it.
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
      }
      const callId = await startCall(type);
      successHaptic();
      openCallOverlay(callId, isCamReq ? facing : undefined);
    } catch (error) {
      Alert.alert('Could not start check-in', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickPing = (id: string, label: string, text: string) => {
    if (!partnerId) {
      router.push(CONNECT_ROUTE);
      return;
    }
    if (!liveState.mine.live_voice_drop_enabled) {
      Alert.alert(
        'Enable quick voice in Settings',
        'Turn on Quick voice drop in Settings before sending voice check-in pings.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => router.push(SETTINGS_ROUTE) },
        ],
      );
      return;
    }
    if (liveState.partner !== null && !liveState.partner.live_voice_drop_enabled) {
      Alert.alert(
        `Waiting on ${firstNamePartner}`,
        `Ask ${firstNamePartner} to turn on Quick voice drop in Settings so both of you have opted in.`,
      );
      return;
    }
    if (sendingPingId) return;
    tapHaptic();
    setSendingPingId(id);
    setFailedPingId(null);
    setSentPingId(null);
    showToast(`Sending “${label}”…`, 'sending', true);

    void sendHeartbeat('custom', text)
      .then(({ delivery }) => {
        const verdict = describeHeartbeatDelivery(`“${label}”`, firstNamePartner, delivery);
        if (verdict.delivered) {
          successHaptic();
          setSentPingId(id);
          showToast(verdict.message, 'ok', false);
        } else {
          errorHaptic();
          setFailedPingId(id);
          showToast(verdict.message, 'warn', false);
        }
        if (sentPingTimerRef.current) clearTimeout(sentPingTimerRef.current);
        sentPingTimerRef.current = setTimeout(() => {
          setSentPingId(null);
          setFailedPingId(null);
        }, 2200);
      })
      .catch((error) => {
        errorHaptic();
        setFailedPingId(id);
        showToast(`Not sent to ${firstNamePartner} · check connection`, 'warn', false);
        Alert.alert(
          `Could not send to ${firstNamePartner}`,
          error instanceof Error ? error.message : 'Check your connection and try again.',
        );
      })
      .finally(() => {
        setSendingPingId(null);
      });
  };

  const camStatus = liveState.mutualCamera
    ? 'Mutual'
    : liveState.mine.live_camera_checkin_enabled
      ? 'Waiting'
      : 'Off';
  const audioStatus = liveState.mutualAudio
    ? 'Mutual'
    : liveState.mine.live_audio_checkin_enabled
      ? 'Waiting'
      : 'Off';
  const voiceStatus = liveState.mutualVoice
    ? 'Mutual'
    : liveState.mine.live_voice_drop_enabled
      ? 'Waiting'
      : 'Off';

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 12, 22),
            paddingBottom: Math.max(insets.bottom + 8, 14) + 84,
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Minimal header with Settings shortcut */}
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={styles.title}>Live</Text>
            <Text style={styles.subtitle}>Mutual check-ins & quick voice.</Text>
          </View>
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Open Settings"
            onPress={() => { tapHaptic(); router.push(SETTINGS_ROUTE); }}
            style={styles.settingsBtn}
          >
            <Ionicons name="settings-outline" size={19} color={colors.text} />
          </ScalePressable>
        </View>

        {!partnerId && !hydrated ? null : !partnerId ? (
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Ionicons name="radio-outline" size={20} color={colors.accent} />
            </View>
            <Text style={styles.cardTitle}>Pair first</Text>
            <Text style={styles.bodyCenter}>
              Live camera, audio, and quick voice check-ins unlock once you pair with your partner.
            </Text>
            <ScalePressable
              accessibilityRole="button"
              onPress={() => router.push(CONNECT_ROUTE)}
              containerStyle={styles.fullWidth}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Go to Connect</Text>
            </ScalePressable>
          </View>
        ) : (
          <View style={styles.stack}>
            {/* 1. Camera Check-in (Front / Back) */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={styles.iconCircle}>
                  <Ionicons name="videocam-outline" size={19} color={colors.accent} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>Camera check-in</Text>
                  <Text style={styles.cardSub}>One-way live view · your mic & camera stay off</Text>
                </View>
                <StatusChip label={camStatus} active={liveState.mutualCamera} />
              </View>

              {previewOpen && cameraPermission?.granted ? (
                <View style={styles.previewBox}>
                  <CameraView style={StyleSheet.absoluteFill} facing={facing} />
                  <View style={styles.previewTag}>
                    <View style={styles.liveDot} />
                    <Text style={styles.previewTagText}>{facing === 'front' ? 'Front' : 'Back'} preview</Text>
                  </View>
                </View>
              ) : null}

              <View style={styles.lensRow}>
                <View style={styles.segmented}>
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: facing === 'front' }}
                    onPress={() => { tapHaptic(); setFacing('front'); }}
                    containerStyle={styles.flex}
                    style={[styles.segBtn, facing === 'front' && styles.segBtnActive]}
                  >
                    <Text style={[styles.segText, facing === 'front' && styles.segTextActive]}>Front</Text>
                  </ScalePressable>
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: facing === 'back' }}
                    onPress={() => { tapHaptic(); setFacing('back'); }}
                    containerStyle={styles.flex}
                    style={[styles.segBtn, facing === 'back' && styles.segBtnActive]}
                  >
                    <Text style={[styles.segText, facing === 'back' && styles.segTextActive]}>Back</Text>
                  </ScalePressable>
                </View>

                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => void handleTogglePreview()}
                  style={styles.previewBtn}
                >
                  <Ionicons name={previewOpen ? 'eye-off-outline' : 'eye-outline'} size={16} color={colors.text} />
                  <Text style={styles.previewBtnText}>{previewOpen ? 'Hide' : 'Preview'}</Text>
                </ScalePressable>
              </View>

              <ScalePressable
                accessibilityRole="button"
                disabled={busyAction !== null}
                onPress={() => void handleStartCheckin(facing === 'back' ? 'camera_back' : 'camera_front')}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                <Ionicons name="videocam-outline" size={17} color={colors.accent} />
                <Text style={styles.primaryBtnText}>
                  {busyAction === 'camera_front' || busyAction === 'camera_back'
                    ? 'Requesting…'
                    : `Request ${facing} camera view`}
                </Text>
              </ScalePressable>
            </View>

            {/* 2. Audio Check-in */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={styles.iconCircle}>
                  <Ionicons name="mic-outline" size={19} color={colors.accent} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>Audio check-in</Text>
                  <Text style={styles.cardSub}>One-way live listen · your mic stays off</Text>
                </View>
                <StatusChip label={audioStatus} active={liveState.mutualAudio} />
              </View>

              <ScalePressable
                accessibilityRole="button"
                disabled={busyAction !== null}
                onPress={() => void handleStartCheckin('audio_listen')}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                <Ionicons name="mic-outline" size={17} color={colors.accent} />
                <Text style={styles.primaryBtnText}>
                  {busyAction === 'audio_listen' ? 'Requesting…' : 'Request audio check-in'}
                </Text>
              </ScalePressable>
            </View>

            {/* 3. Quick Voice Drop / Instant Speak Request */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={styles.iconCircle}>
                  <Ionicons name="volume-medium-outline" size={19} color={colors.accent} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>Quick voice</Text>
                  <Text style={styles.cardSub}>Tap to ping {firstNamePartner} to talk right away</Text>
                </View>
                <StatusChip label={voiceStatus} active={liveState.mutualVoice} />
              </View>

              <View style={styles.pingRow}>
                {QUICK_VOICE_PINGS.map((ping) => {
                  const isSending = sendingPingId === ping.id;
                  const isSent = sentPingId === ping.id;
                  const isFailed = failedPingId === ping.id;
                  return (
                    <ScalePressable
                      key={ping.id}
                      accessibilityRole="button"
                      disabled={sendingPingId !== null}
                      onPress={() => handleQuickPing(ping.id, ping.label, ping.text)}
                      containerStyle={styles.pingWrap}
                      style={[
                        styles.pingPill,
                        isSent && styles.pingPillSent,
                        isFailed && styles.pingPillFailed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.pingText,
                          isSent && styles.pingTextSent,
                          isFailed && styles.pingTextFailed,
                        ]}
                        numberOfLines={1}
                      >
                        {isSending ? 'Sending…' : isSent ? 'Delivered ✓' : isFailed ? 'Not delivered' : ping.label}
                      </Text>
                    </ScalePressable>
                  );
                })}
              </View>
            </View>

            {/* Consent & transparency footer */}
            <View style={styles.privacyNote}>
              <Ionicons name="shield-checkmark-outline" size={15} color={colors.textSubtle} />
              <Text style={styles.privacyText}>
                Both partners must enable these toggles in Settings. Active camera or mic sessions always show a visible indicator and stop immediately when ended.
              </Text>
            </View>
          </View>
        )}
      </ModernRefreshScroll>
      {toastText ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.toastWrap, { bottom: Math.max(insets.bottom + 8, 14) + 78, opacity: toastOpacity }]}
        >
          <View style={[styles.toastPill, toastTone === 'warn' && styles.toastPillWarn]}>
            <Ionicons
              name={toastTone === 'warn' ? 'alert-circle' : toastTone === 'sending' ? 'time-outline' : 'checkmark-circle'}
              size={15}
              color={toastTone === 'warn' ? '#FCA5A5' : toastTone === 'sending' ? colors.textMuted : colors.accent}
            />
            <Text style={styles.toastText} numberOfLines={2}>{toastText}</Text>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

function StatusChip({ label, active }: { label: string; active: boolean }) {
  return (
    <View style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { alignSelf: 'stretch' },
  stack: { gap: 14 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 2,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    marginTop: 2,
  },
  settingsBtn: {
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

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    gap: 14,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  cardSub: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    marginTop: 1,
  },
  bodyCenter: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19.5,
    textAlign: 'center',
  },

  chip: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 112,
    overflow: 'hidden',
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.30)',
  },
  chipText: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 10,
    fontWeight: '500',
  },
  chipTextActive: {
    color: colors.accent,
  },

  previewBox: {
    height: 196,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.backgroundDeep,
  },
  previewTag: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(9, 16, 15, 0.80)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  previewTagText: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 11 },

  lensRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  segmented: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  segBtnActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.15)',
  },
  segText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '500',
  },
  segTextActive: {
    color: colors.accent,
    fontWeight: '600',
  },
  previewBtn: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  previewBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },

  primaryBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14.5,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  neutralBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  neutralBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },

  pingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pingWrap: { flexGrow: 1 },
  pingPill: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pingPillSent: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  pingPillFailed: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  pingText: {
    fontFamily: fontFamily.medium,
    color: '#DCE6E2',
    fontSize: 12.5,
    fontWeight: '500',
  },
  pingTextSent: {
    color: colors.accent,
    fontWeight: '600',
  },
  pingTextFailed: {
    color: colors.dangerText,
    fontWeight: '600',
  },

  toastWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(10, 18, 17, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.32)',
    overflow: 'hidden',
  },
  toastPillWarn: {
    borderColor: colors.dangerBorder,
  },
  toastText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },

  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    paddingHorizontal: 6,
    paddingTop: 2,
  },
  privacyText: {
    fontFamily: fontFamily.regular,
    flex: 1,
    color: colors.textSubtle,
    fontSize: 12,
    lineHeight: 17.5,
  },
});
