import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { answerCall, callHref, declineCall, loadIncomingRingingCall, type CallSession } from '@/services/calls';
import { PulseDot } from '@/components/ui/Motion';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { warningHaptic } from '@/services/haptics';
import { colors, elevation, motion, radius, spacing, touchTarget } from '@/theme/tokens';

export function IncomingCallBanner() {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const reduced = useReducedMotion();
  const slideY = useRef(new Animated.Value(-120)).current;
  const [userId, setUserId] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<CallSession | null>(null);
  const [callerName, setCallerName] = useState('Your partner');
  const [busy, setBusy] = useState(false);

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
      if (!call) { setIncoming(null); return; }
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
    if (!incoming) return;
    if (reduced) { slideY.setValue(0); return; }
    slideY.setValue(-120);
    Animated.spring(slideY, { toValue: 0, ...motion.spring, useNativeDriver: true }).start();
  }, [incoming?.id, reduced, slideY]);

  if (!incoming || pathname.startsWith('/call/')) return null;

  async function onAnswer() {
    if (!incoming || busy) return;
    setBusy(true);
    try {
      await answerCall(incoming.id);
      const id = incoming.id;
      setIncoming(null);
      router.push(callHref(id));
    } catch {
      setIncoming(null);
    } finally {
      setBusy(false);
    }
  }

  async function onDecline() {
    if (!incoming || busy) return;
    setBusy(true);
    try {
      await declineCall(incoming.id);
    } finally {
      setIncoming(null);
      setBusy(false);
    }
  }

  return (
    <Animated.View style={[styles.wrap, { top: Math.max(insets.top + 8, 14), transform: [{ translateY: slideY }] }]} pointerEvents="box-none">
      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <Ionicons name={incoming.call_type === 'video' ? 'videocam' : 'call'} size={20} color={colors.background} />
        </View>
        <View style={styles.info}>
          <View style={styles.kickerRow}>
            <PulseDot color={colors.accent} size={6} />
            <Text style={styles.kicker}>INCOMING {incoming.call_type.toUpperCase()} CALL</Text>
          </View>
          <Text style={styles.name} numberOfLines={1}>{callerName}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Decline call" disabled={busy} onPress={onDecline} style={[styles.actionBtn, styles.decline]}>
          <Ionicons name="close" size={22} color={colors.dangerText} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Answer call" disabled={busy} onPress={onAnswer} style={[styles.actionBtn, styles.accept]}>
          <Ionicons name="checkmark" size={22} color={colors.background} />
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
    gap: spacing.gap,
    backgroundColor: 'rgba(14, 26, 24, 0.94)',
    borderWidth: 1.25,
    borderColor: colors.accent,
    borderRadius: radius.xl,
    padding: spacing.md,
    ...elevation.floating,
  },
  iconWrap: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1 },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  kicker: { color: colors.accent, fontSize: 10, fontWeight: '800', letterSpacing: 1.1 },
  name: { color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 1 },
  actionBtn: { width: touchTarget, height: touchTarget, borderRadius: touchTarget / 2, alignItems: 'center', justifyContent: 'center' },
  decline: { backgroundColor: colors.dangerSurface, borderWidth: 1, borderColor: colors.dangerBorder },
  accept: { backgroundColor: colors.lime },
});
