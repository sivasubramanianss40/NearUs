import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { answerCall, declineCall, endCall, loadCall, requestLiveKitToken, type CallSession } from '@/services/calls';
import { tapHaptic } from '@/services/haptics';
import { AmbientCanvas, ModernButton, OrbitRadar, Reveal, ScalePressable, StatusPill, SurfaceCard } from '@/components/ui/UiBundle';
import { colors, radius, spacing, typography } from '@/theme/tokens';
import { Alert } from '@/services/alert';

export default function CallScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const callId = typeof id === 'string' ? id : '';
  const insets = useSafeAreaInsets();
  const [cameraPerm, requestCameraPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm] = useMicrophonePermissions();

  const [userId, setUserId] = useState<string | null>(null);
  const [call, setCall] = useState<CallSession | null>(null);
  const [partnerName, setPartnerName] = useState('Your partner');
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [tokenReady, setTokenReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadState = useCallback(async () => {
    if (!supabase || !callId) { setLoading(false); return; }
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      setUserId(auth.user.id);
      const session = await loadCall(callId);
      setCall(session);
      if (session) {
        setCameraOn(session.call_type === 'video');
        const otherId = session.caller_id === auth.user.id ? session.callee_id : session.caller_id;
        const { data: profile } = await supabase.from('profiles').select('display_name').eq('id', otherId).maybeSingle();
        if (profile?.display_name) setPartnerName(profile.display_name);
      }
    } catch (error) {
      Alert.alert('Could not load call', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLoading(false);
    }
  }, [callId]);

  useEffect(() => { void loadState(); }, [loadState]);

  useEffect(() => {
    if (!supabase || !callId) return;
    const channel = supabase
      .channel(uniqueChannelName(`call:${callId}`))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'call_sessions', filter: `id=eq.${callId}` }, (payload) => {
        setCall(payload.new as CallSession);
      })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [callId]);

  useEffect(() => {
    if (!call || call.status !== 'active' || tokenReady) return;
    let cancelled = false;
    const connect = async () => {
      const mic = micPerm?.granted ? micPerm : await requestMicPerm();
      if (!mic.granted) setMediaNotice('Microphone permission was denied. Enable it in device settings to speak.');
      if (call.call_type === 'video') {
        const cam = cameraPerm?.granted ? cameraPerm : await requestCameraPerm();
        if (!cam.granted) {
          setCameraOn(false);
          setMediaNotice('Camera permission was denied. Video preview is off.');
        }
      }
      try {
        await requestLiveKitToken(call.couple_id, call.id);
        if (!cancelled) {
          setTokenReady(true);
          setMediaNotice('Signaling & LiveKit token ready. Install @livekit/react-native in a native build for two-way WebRTC media.');
        }
      } catch (error) {
        if (!cancelled) {
          setMediaNotice(error instanceof Error ? `Signaling connected. Media pending: ${error.message}` : 'LiveKit secrets are not configured on the server yet.');
        }
      }
    };
    void connect();
    return () => { cancelled = true; };
  }, [call, tokenReady, micPerm, cameraPerm, requestMicPerm, requestCameraPerm]);

  useEffect(() => {
    if (!call || call.status !== 'active' || !call.answered_at) return;
    const start = new Date(call.answered_at).getTime();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [call]);

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  async function onHangup() {
    if (!call || busy) return;
    tapHaptic();
    setBusy(true);
    try { await endCall(call.id); leave(); } catch { leave(); } finally { setBusy(false); }
  }

  async function onAccept() {
    if (!call || busy) return;
    tapHaptic();
    setBusy(true);
    try {
      await answerCall(call.id);
      setCall({ ...call, status: 'active', answered_at: new Date().toISOString() });
    } catch (error) {
      Alert.alert('Could not answer call', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function onDecline() {
    if (!call || busy) return;
    tapHaptic();
    setBusy(true);
    try { await declineCall(call.id); leave(); } finally { setBusy(false); }
  }

  const formatTimer = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const isCallee = call && userId && call.callee_id === userId;
  const isEnded = call && ['ended', 'declined', 'missed'].includes(call.status);
  const showLocalPreview = call?.status === 'active' && cameraOn && cameraPerm?.granted;

  return (
    <AmbientCanvas mood="teal">
    <View style={[styles.root, { paddingTop: Math.max(insets.top + 20, 32), paddingBottom: Math.max(insets.bottom + 24, 34) }]}>
      {showLocalPreview ? (
        <View style={[styles.previewCard, { top: Math.max(insets.top + 12, 24) }]}>
          <CameraView style={StyleSheet.absoluteFill} facing="front" />
          <View style={styles.previewBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.previewBadgeText}>LIVE CAM</Text>
          </View>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /></View>
      ) : !call ? (
        <View style={styles.center}>
          <SurfaceCard style={styles.emptyCard}>
            <Text style={styles.title}>Call unavailable</Text>
            <Text style={styles.subtitle}>This call session could not be found or has expired.</Text>
            <ModernButton label="Back to NearUs" onPress={leave} />
          </SurfaceCard>
        </View>
      ) : (
        <>
          <Reveal delay={0} style={styles.header}>
            <StatusPill
              label={`${call.call_type.toUpperCase()} · ${call.status.toUpperCase()}`}
              tone={call.status === 'active' ? 'lime' : call.status === 'ringing' ? 'accent' : 'neutral'}
              pulse={call.status === 'ringing' || call.status === 'active'}
            />
            <View style={styles.radarWrap}>
              <OrbitRadar size={168} active={call.status === 'ringing' || call.status === 'active'} />
            </View>
            <Text style={styles.title}>{partnerName}</Text>
            <Text style={styles.timer}>
              {call.status === 'active'
                ? formatTimer(elapsedSec)
                : call.status === 'ringing'
                  ? isCallee ? 'Incoming call…' : 'Ringing…'
                  : call.status === 'declined' ? 'Call declined' : call.status === 'missed' ? 'No answer' : 'Call ended'}
            </Text>
            <View style={styles.indicatorRow}>
              <StatusPill label={micMuted ? 'MIC MUTED' : 'MIC ON'} tone={micMuted ? 'danger' : 'accent'} />
              {call.call_type === 'video' ? (
                <StatusPill label={cameraOn ? 'CAM ON' : 'CAM OFF'} tone={cameraOn ? 'accent' : 'neutral'} />
              ) : null}
            </View>
          </Reveal>

          {mediaNotice ? (
            <SurfaceCard tone="raised" style={styles.notice}>
              <Text style={styles.noticeText}>{mediaNotice}</Text>
            </SurfaceCard>
          ) : null}

          <View style={styles.controls}>
            {isEnded ? (
              <ModernButton label="Back to NearUs" variant="lime" onPress={leave} style={styles.fullBtn} />
            ) : call.status === 'ringing' && isCallee ? (
              <View style={styles.row}>
                <ScalePressable accessibilityRole="button" accessibilityLabel="Decline call" disabled={busy} onPress={onDecline} style={[styles.circleBtn, styles.hangup]}>
                  <Ionicons name="close" size={32} color={colors.text} />
                </ScalePressable>
                <ScalePressable accessibilityRole="button" accessibilityLabel="Answer call" disabled={busy} onPress={onAccept} style={[styles.circleBtn, styles.answer]}>
                  <Ionicons name="call" size={30} color={colors.background} />
                </ScalePressable>
              </View>
            ) : (
              <View style={styles.row}>
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                  onPress={() => { tapHaptic(); setMicMuted((m) => !m); }}
                  style={[styles.circleBtn, styles.neutral, micMuted && styles.activeToggle]}
                >
                  <Ionicons name={micMuted ? 'mic-off' : 'mic'} size={26} color={colors.text} />
                </ScalePressable>
                {call.call_type === 'video' ? (
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel={cameraOn ? 'Turn camera off' : 'Turn camera on'}
                    onPress={async () => {
                      tapHaptic();
                      if (!cameraOn && !cameraPerm?.granted) {
                        const res = await requestCameraPerm();
                        if (!res.granted) return;
                      }
                      setCameraOn((c) => !c);
                    }}
                    style={[styles.circleBtn, styles.neutral, !cameraOn && styles.activeToggle]}
                  >
                    <Ionicons name={cameraOn ? 'videocam' : 'videocam-off'} size={26} color={colors.text} />
                  </ScalePressable>
                ) : null}
                <ScalePressable accessibilityRole="button" accessibilityLabel="End call" disabled={busy} onPress={onHangup} style={[styles.circleBtn, styles.hangup]}>
                  <Ionicons name="call" size={28} color={colors.text} style={{ transform: [{ rotate: '135deg' }] }} />
                </ScalePressable>
              </View>
            )}
          </View>
        </>
      )}
    </View>
    </AmbientCanvas>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 24 },
  center: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' },
  emptyCard: { width: '100%', maxWidth: 380, alignItems: 'center' },
  header: { alignItems: 'center', gap: 12, marginTop: 12 },
  radarWrap: { marginVertical: 10 },
  title: { color: colors.text, ...typography.display, textAlign: 'center' },
  subtitle: { color: colors.textMuted, ...typography.bodyMuted, textAlign: 'center' },
  timer: { color: colors.lime, fontSize: 18, fontWeight: '700' },
  indicatorRow: { flexDirection: 'row', gap: spacing.gap, marginTop: 4 },
  previewCard: { width: 132, height: 184, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1.5, borderColor: colors.accent, position: 'absolute', right: 18, zIndex: 10 },
  previewBadge: { position: 'absolute', bottom: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,17,0.85)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.pill },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.danger },
  previewBadgeText: { color: colors.text, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  notice: { width: '100%', maxWidth: 380, padding: spacing.md },
  noticeText: { color: colors.textMuted, ...typography.caption, textAlign: 'center' },
  controls: { width: '100%', alignItems: 'center', marginBottom: 8 },
  fullBtn: { width: '100%', maxWidth: 320 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  circleBtn: { width: 70, height: 70, borderRadius: 35, alignItems: 'center', justifyContent: 'center' },
  neutral: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.borderStrong },
  activeToggle: { backgroundColor: colors.surfaceOverlay, borderColor: colors.textMuted },
  hangup: { backgroundColor: colors.danger },
  answer: { backgroundColor: colors.lime },
});
