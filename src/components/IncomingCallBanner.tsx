import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { answerCall, cameraFacingForType, declineCall, isAudioListenType, isCameraViewType, isOneWayCheckinType, loadIncomingRingingCall, type CallSession } from '@/services/calls';
import { getActiveCallOverlay, openCallOverlay, subscribeCallOverlay } from '@/services/callOverlay';
import { startCallRingtone, stopCallRingtone } from '@/services/callRingtone';
import { isProtectMyLoveEnabledSync, subscribeProtectMyLove } from '@/services/protectMyLove';
import { warningHaptic } from '@/services/haptics';
import { colors, elevation, fontFamily, touchTarget } from '@/theme/tokens';

export function IncomingCallBanner() {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const slideY = useRef(new Animated.Value(-110)).current;
  const [userId, setUserId] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<CallSession | null>(null);
  const [callerName, setCallerName] = useState('Your partner');
  const [busy, setBusy] = useState(false);
  const [protectOn, setProtectOn] = useState(() => isProtectMyLoveEnabledSync());
  const [overlayOpen, setOverlayOpen] = useState(() => Boolean(getActiveCallOverlay()));

  useEffect(() => subscribeProtectMyLove(setProtectOn), []);
  useEffect(() => subscribeCallOverlay((active) => setOverlayOpen(Boolean(active))), []);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setUserId(data.session?.user?.id ?? null);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setUserId(session?.user?.id ?? null);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !userId) {
      setIncoming(null);
      return;
    }

    const fetchPartnerAndSet = async (call: CallSession | null) => {
      // One-way Live camera/audio check-ins arrive strictly via calm notification (Allow & share / Decline),
      // never as an intrusive phone-call banner.
      if (!call || isOneWayCheckinType(call.call_type)) {
        setIncoming(null);
        return;
      }
      setIncoming(call);
      warningHaptic();
      const { data } = await supabase!.from('profiles').select('display_name').eq('id', call.caller_id).maybeSingle();
      setCallerName(data?.display_name ?? 'Your partner');
    };

    void loadIncomingRingingCall(userId).then(fetchPartnerAndSet);
    const channel = supabase
      .channel(uniqueChannelName(`incoming-calls:${userId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'call_sessions', filter: `callee_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as CallSession | undefined;
          if (!row) return;
          if (row.status === 'ringing') void fetchPartnerAndSet(row);
          else setIncoming((current) => (current?.id === row.id ? null : current));
        },
      )
      .subscribe();

    return () => { void supabase?.removeChannel(channel); };
  }, [userId]);

  useEffect(() => {
    if (!incoming || protectOn || overlayOpen) {
      stopCallRingtone();
      return;
    }
    if (pathname.startsWith('/call/')) return;
    slideY.setValue(-110);
    Animated.timing(slideY, { toValue: 0, duration: 220, useNativeDriver: true }).start();
    // Only play the loud continuous phone ringtone for actual voice/video calls,
    // not calm one-way camera/audio check-in requests.
    if (!isOneWayCheckinType(incoming.call_type)) {
      startCallRingtone();
    }
    return () => {
      stopCallRingtone();
    };
  }, [incoming?.id, incoming?.call_type, pathname, protectOn, overlayOpen, slideY]);

  if (!incoming || protectOn || overlayOpen || pathname.startsWith('/call/')) return null;

  async function onAnswer() {
    if (!incoming || busy) return;
    stopCallRingtone();
    setBusy(true);
    try {
      await answerCall(incoming.id);
      const id = incoming.id;
      setIncoming(null);
      openCallOverlay(id);
    } catch {
      setIncoming(null);
    } finally {
      setBusy(false);
    }
  }

  async function onDecline() {
    if (!incoming || busy) return;
    stopCallRingtone();
    setBusy(true);
    try {
      await declineCall(incoming.id);
    } finally {
      setIncoming(null);
      setBusy(false);
    }
  }

  const isOneWayCam = isCameraViewType(incoming.call_type);
  const isOneWayAudio = isAudioListenType(incoming.call_type);
  const isOneWay = isOneWayCam || isOneWayAudio;
  const lensLabel = cameraFacingForType(incoming.call_type) === 'back' ? 'BACK' : 'FRONT';

  return (
    <Animated.View style={[styles.wrap, { top: Math.max(insets.top + 8, 14), transform: [{ translateY: slideY }] }]} pointerEvents="box-none">
      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <Ionicons
            name={isOneWayAudio ? 'mic' : incoming.call_type === 'audio' ? 'call' : 'videocam'}
            size={19}
            color="#061412"
          />
        </View>
        <View style={styles.info}>
          <Text style={styles.kicker}>
            {isOneWayCam
              ? `${lensLabel} CAMERA CHECK-IN`
              : isOneWayAudio
                ? 'AUDIO CHECK-IN'
                : `INCOMING ${incoming.call_type.toUpperCase()} CALL`}
          </Text>
          <Text style={styles.name} numberOfLines={1}>
            {isOneWayCam
              ? `${callerName} wants to view`
              : isOneWayAudio
                ? `${callerName} wants to listen`
                : callerName}
          </Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={isOneWay ? 'Decline check-in' : 'Decline call'} disabled={busy} onPress={onDecline} style={[styles.actionBtn, styles.decline]}>
          <Ionicons name="close" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={isOneWay ? 'Allow and share' : 'Answer call'} disabled={busy} onPress={onAnswer} style={[styles.actionBtn, styles.accept]}>
          <Ionicons name={isOneWayCam ? 'videocam' : isOneWayAudio ? 'mic' : 'call'} size={19} color="#061412" />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, zIndex: 100 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(11, 20, 18, 0.97)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    borderRadius: 24,
    padding: 12,
    overflow: 'hidden',
    ...elevation.floating,
  },
  iconWrap: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, minWidth: 0 },
  kicker: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 10, fontWeight: '600', letterSpacing: 1 },
  name: { fontFamily: fontFamily.bold, color: colors.text, fontSize: 15.5, fontWeight: '700', marginTop: 1 },
  actionBtn: { width: touchTarget, height: touchTarget, borderRadius: touchTarget / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  decline: { backgroundColor: '#C84444' },
  accept: { backgroundColor: colors.accent },
});
