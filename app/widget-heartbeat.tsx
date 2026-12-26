import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { sendHeartbeat, type HeartbeatType } from '@/services/pairing';
import { supabase } from '@/services/supabase';
import { successHaptic } from '@/services/haptics';
import { AmbientCanvas, ModernButton, OrbitRadar, Reveal, SurfaceCard } from '@/components/ui/UiBundle';
import { colors, spacing, typography } from '@/theme/tokens';

export default function WidgetHeartbeatScreen() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  const started = useRef(false);
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState('Sending your note…');
  const [status, setStatus] = useState<'sending' | 'sent' | 'error' | 'signed_out'>('sending');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const allowed: HeartbeatType[] = ['thinking_of_you', 'hug', 'kiss', 'missing_you', 'good_morning', 'good_night'];
    const kind: HeartbeatType = allowed.includes(type as HeartbeatType) ? (type as HeartbeatType) : 'thinking_of_you';

    const run = async () => {
      if (!supabase) {
        setMessage('NearUs is not configured yet.');
        setStatus('error');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setMessage('Sign in to NearUs before sending a note from the widget.');
        setStatus('signed_out');
        return;
      }
      const { delivery } = await sendHeartbeat(kind);
      successHaptic();
      if (delivery.delivery_error) {
        setMessage(`Saved, though push delivery could not be confirmed: ${delivery.delivery_error}`);
      } else if (delivery.sent === 0) {
        const reason = delivery.suppressed === 'quiet_hours'
          ? 'Your partner has quiet hours enabled, so no push was sent.'
          : delivery.suppressed === 'disabled'
            ? 'Your partner disabled heartbeat alerts.'
            : delivery.suppressed === 'no_registered_devices'
              ? 'Your partner has no push-enabled device registered.'
              : 'Push delivery was not confirmed.';
        setMessage(`Your note was saved. ${reason}`);
      } else {
        const wording: Record<Exclude<HeartbeatType, 'custom'>, string> = {
          thinking_of_you: 'They’ll know you’re thinking of them.',
          hug: 'A little hug is on its way.',
          kiss: 'A kiss is on its way.',
          missing_you: 'They’ll know how much you miss them.',
          good_morning: 'Good morning sent with warmth.',
          good_night: 'Sweet dreams sent with care.',
        };
        setMessage(kind === 'custom' ? 'Your note is on its way.' : wording[kind]);
      }
      setStatus('sent');
    };

    void run().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : 'Your note could not be sent. Open NearUs and try again.');
      setStatus('error');
    });
  }, [type]);

  return (
    <AmbientCanvas mood="teal">
    <View style={[styles.root, { paddingTop: Math.max(insets.top + 24, 32), paddingBottom: Math.max(insets.bottom + 24, 32) }]}>
      <Reveal delay={0} style={styles.wrap}>
        <SurfaceCard tone="hero" style={styles.card}>
          {status === 'sending' ? (
            <OrbitRadar size={108} active />
          ) : (
            <View style={[styles.iconCircle, status === 'error' && styles.iconError]}>
              <Ionicons
                name={status === 'sent' ? 'heart' : status === 'signed_out' ? 'lock-closed-outline' : 'alert-circle-outline'}
                size={38}
                color={status === 'sent' ? colors.lime : status === 'error' ? colors.dangerText : colors.accent}
              />
            </View>
          )}
          <Text style={styles.kicker}>A MOMENT OF CLOSENESS</Text>
          <Text style={styles.title}>
            {status === 'sending' ? 'One moment' : status === 'signed_out' ? 'Sign in required' : status === 'error' ? 'Couldn’t send' : 'Sent with care'}
          </Text>
          <Text style={styles.body}>{message}</Text>
          {status === 'sending' ? (
            <ActivityIndicator color={colors.accent} style={styles.loader} />
          ) : (
            <ModernButton
              label={status === 'signed_out' ? 'Sign in' : status === 'error' ? 'Open NearUs' : 'Back to NearUs'}
              variant="lime"
              onPress={() => router.replace(status === 'signed_out' ? '/(auth)/sign-in' : '/(tabs)')}
              style={styles.btn}
            />
          )}
        </SurfaceCard>
      </Reveal>
    </View>
    </AmbientCanvas>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },
  wrap: { width: '100%', maxWidth: 400 },
  card: { gap: spacing.md },
  iconCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconError: { backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder },
  kicker: { color: colors.accent, ...typography.kicker, marginTop: 4 },
  title: { color: colors.text, ...typography.title, textAlign: 'center' },
  body: { color: colors.textMuted, ...typography.bodyMuted, textAlign: 'center' },
  loader: { marginTop: 8 },
  btn: { width: '100%', marginTop: 8 },
});
