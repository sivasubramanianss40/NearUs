import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { sendHeartbeat, type HeartbeatType } from '@/services/pairing';
import { colors, radius, spacing } from '@/theme/tokens';

export default function WidgetHeartbeatScreen() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  const started = useRef(false);
  const [message, setMessage] = useState('Sending your note…');
  const [status, setStatus] = useState<'sending' | 'sent' | 'error'>('sending');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const kind: HeartbeatType = type === 'hug' ? 'hug' : 'thinking_of_you';
    void sendHeartbeat(kind).then(() => { setMessage(kind === 'hug' ? 'A little hug is on its way.' : 'They’ll know you’re thinking of them.'); setStatus('sent'); })
      .catch((error: unknown) => { setMessage(error instanceof Error ? error.message : 'Your note could not be sent. Open NearUs and try again.'); setStatus('error'); });
  }, [type]);

  return <View style={styles.root}>
    <View style={styles.glow}><Text style={styles.heart}>♡</Text></View>
    <Text style={styles.kicker}>A MOMENT OF CLOSENESS</Text>
    <Text style={styles.title}>{status === 'sending' ? 'One moment' : status === 'error' ? 'Couldn’t send' : 'Sent with care'}</Text>
    <Text style={styles.body}>{message}</Text>
    {status === 'sending' ? <ActivityIndicator color={colors.accent} style={styles.loader} /> : <Pressable accessibilityRole="button" onPress={() => router.replace('/(tabs)')} style={styles.button}><Text style={styles.buttonText}>{status === 'error' ? 'Open NearUs' : 'Back to NearUs'}</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', padding: 28 }, glow: { width: 92, height: 92, borderRadius: 46, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', marginBottom: 26 }, heart: { color: colors.lime, fontSize: 46, lineHeight: 54 }, kicker: { color: colors.accent, fontSize: 11, letterSpacing: 1.7, fontWeight: '700' }, title: { color: colors.text, fontSize: 27, fontWeight: '700', marginTop: 12, textAlign: 'center' }, body: { color: colors.textMuted, fontSize: 15, lineHeight: 23, textAlign: 'center', marginTop: 10, maxWidth: 330 }, loader: { marginTop: 26 }, button: { marginTop: 26, minHeight: 52, paddingHorizontal: spacing.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.lime, borderRadius: radius.pill }, buttonText: { color: colors.background, fontWeight: '700', fontSize: 15 } });
