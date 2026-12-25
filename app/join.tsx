import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { supabase } from '@/services/supabase';
import { colors } from '@/theme/tokens';

export default function JoinScreen() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const invite = typeof code === 'string' ? code : '';
  useEffect(() => {
    if (!invite) return;
    void supabase?.auth.getSession().then(({ data }) => {
      if (data.session) router.replace({ pathname: '/(tabs)', params: { invite } });
    });
  }, [invite]);
  return <View style={styles.root}>
    <Text style={styles.title}>You’ve been invited</Text>
    {invite ? <Text selectable style={styles.code}>{invite}</Text> : <Text style={styles.body}>This invitation link is missing its code. Ask the sender to share a new link.</Text>}
    <Text style={styles.body}>Sign in or create an account, then accept the invitation in NearUs.</Text>
    {invite ? <Link href={{ pathname: '/(auth)/sign-in', params: { invite } }} style={styles.link}>Continue to sign in</Link> : <Link href="/(auth)/sign-in" style={styles.link}>Open NearUs</Link>}
  </View>;
}
const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 18 }, title: { color: colors.text, fontSize: 26, fontWeight: '700', textAlign: 'center' }, code: { color: colors.accent, fontWeight: '700', fontSize: 22, letterSpacing: 1 }, body: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center' }, link: { color: colors.accent, fontWeight: '700', fontSize: 16, padding: 12 } });
