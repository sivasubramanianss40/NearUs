import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '@/services/supabase';
import { extractInviteCode, isValidInviteCode } from '@/utils/format';
import { AmbientCanvas, NearUsLogo, Reveal, SurfaceCard } from '@/components/ui/UiBundle';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function JoinScreen() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const insets = useSafeAreaInsets();
  const raw = typeof code === 'string' ? extractInviteCode(code) : '';
  const invite = isValidInviteCode(raw) ? raw : '';

  useEffect(() => {
    if (!invite) return;
    void supabase?.auth.getSession().then(({ data }) => {
      if (data.session) router.replace({ pathname: '/(tabs)', params: { invite } });
    });
  }, [invite]);

  return (
    <AmbientCanvas mood="teal">
    <View style={[styles.root, { paddingTop: Math.max(insets.top + 24, 32), paddingBottom: Math.max(insets.bottom + 24, 32) }]}>
      <Reveal delay={0} style={styles.wrap}>
        <SurfaceCard tone="hero" style={styles.card}>
          <NearUsLogo size={88} />
          <Text style={styles.kicker}>PRIVATE INVITATION</Text>
          <Text style={styles.title}>You’ve been invited</Text>
          {invite ? (
            <View style={styles.codePill}>
              <Text selectable style={styles.code}>{invite}</Text>
            </View>
          ) : (
            <Text style={styles.body}>This invitation link is missing or has an invalid code. Ask the sender to share a new link.</Text>
          )}
          <Text style={styles.body}>Sign in or create an account to accept it privately inside NearUs.</Text>
          <Link
            href={invite ? { pathname: '/(auth)/sign-in', params: { invite } } : '/(auth)/sign-in'}
            style={styles.cta}
          >
            {invite ? 'Continue to sign in' : 'Open NearUs'}
          </Link>
        </SurfaceCard>
      </Reveal>
    </View>
    </AmbientCanvas>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  wrap: { width: '100%', maxWidth: 420 },
  card: { gap: spacing.md },
  kicker: { color: colors.accent, ...typography.kicker, marginTop: 6 },
  title: { color: colors.text, ...typography.title, textAlign: 'center' },
  codePill: { backgroundColor: colors.input, borderWidth: 1, borderColor: colors.accentDeep, borderRadius: radius.md, paddingHorizontal: 18, paddingVertical: 12 },
  code: { color: colors.lime, fontWeight: '800', fontSize: 20, letterSpacing: 1.1 },
  body: { color: colors.textMuted, ...typography.bodyMuted, textAlign: 'center' },
  cta: {
    color: colors.background,
    backgroundColor: colors.accent,
    fontWeight: '700',
    fontSize: 15,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: radius.pill,
    overflow: 'hidden',
    textAlign: 'center',
    marginTop: 6,
  },
});
