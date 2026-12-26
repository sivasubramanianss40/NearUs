import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { sendHeartbeat, type HeartbeatType } from '@/services/pairing';
import { supabase } from '@/services/supabase';
import { successHaptic } from '@/services/haptics';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily } from '@/theme/tokens';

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
    <View
      style={[
        styles.root,
        {
          paddingTop: Math.max(insets.top + 24, 32),
          paddingBottom: Math.max(insets.bottom + 24, 32),
        },
      ]}
    >
      <View style={styles.card}>
        <View
          style={[
            styles.iconCircle,
            status === 'sent' && styles.iconSent,
            status === 'error' && styles.iconError,
          ]}
        >
          {status === 'sending' ? (
            <ActivityIndicator color={colors.accent} size="large" />
          ) : (
            <Ionicons
              name={status === 'sent' ? 'heart' : status === 'signed_out' ? 'lock-closed-outline' : 'alert-circle-outline'}
              size={34}
              color={status === 'sent' ? colors.accent : status === 'error' ? colors.dangerText : colors.textMuted}
            />
          )}
        </View>

        <Text style={styles.kicker}>NEARUS QUICK NOTE</Text>
        <Text style={styles.title}>
          {status === 'sending'
            ? 'One moment'
            : status === 'signed_out'
              ? 'Sign in required'
              : status === 'error'
                ? 'Couldn’t send'
                : 'Sent with care'}
        </Text>
        <Text style={styles.body}>{message}</Text>

        {status !== 'sending' ? (
          <ScalePressable
            accessibilityRole="button"
            onPress={() => router.replace(status === 'signed_out' ? '/(auth)/sign-in' : '/(tabs)')}
            containerStyle={styles.btnWrap}
            style={styles.btn}
          >
            <Text style={styles.btnText}>
              {status === 'signed_out' ? 'Sign in' : status === 'error' ? 'Open NearUs' : 'Back to NearUs'}
            </Text>
          </ScalePressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  iconSent: {
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderColor: 'rgba(45, 212, 191, 0.3)',
  },
  iconError: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11,
    letterSpacing: 1.4,
    marginTop: 2,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  body: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 14.5,
    lineHeight: 21,
    textAlign: 'center',
  },
  btnWrap: {
    width: '100%',
    alignSelf: 'stretch',
    marginTop: 10,
  },
  btn: {
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  btnText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 14.5,
    fontWeight: '600',
  },
});
