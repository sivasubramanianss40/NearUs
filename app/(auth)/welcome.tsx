import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { NearUsLogo, ScalePressable } from '@/components/ui/UiBundle';
import { markBootReady } from '@/services/bootState';
import { tapHaptic } from '@/services/haptics';
import { colors, fontFamily } from '@/theme/tokens';

const HIGHLIGHTS = [
  { icon: 'heart-outline' as const, title: 'One-tap moments', desc: 'Quiet notes & affection without pressure' },
  { icon: 'navigate-outline' as const, title: 'Mutual Orbit', desc: 'Live distance & map only when you share' },
  { icon: 'shield-checkmark-outline' as const, title: 'Safety & Meet-up', desc: 'SOS, check-in timer & live QR passes' },
] as const;

export default function WelcomeScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const inviteParam = typeof invite === 'string' && invite.trim() ? invite.trim() : undefined;
  const insets = useSafeAreaInsets();

  useEffect(() => {
    markBootReady();
  }, []);

  const goSignUp = () => {
    tapHaptic();
    router.push(inviteParam ? { pathname: '/(auth)/sign-up', params: { invite: inviteParam } } : '/(auth)/sign-up');
  };

  const goSignIn = () => {
    tapHaptic();
    router.push(inviteParam ? { pathname: '/(auth)/sign-in', params: { invite: inviteParam } } : '/(auth)/sign-in');
  };

  return (
    <View style={styles.root}>
      <Svg style={styles.topGlow} width="100%" height={280} pointerEvents="none">
        <Defs>
          <LinearGradient id="welcomeGlow" x1="50%" y1="0%" x2="50%" y2="100%">
            <Stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.14" />
            <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="280" fill="url(#welcomeGlow)" />
      </Svg>

      <View
        style={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 36, 56),
            paddingBottom: Math.max(insets.bottom + 24, 34),
          },
        ]}
      >
        {/* Minimal Brand Hero */}
        <View style={styles.hero}>
          <NearUsLogo size={82} />
          <View style={styles.heroCopy}>
            <Text style={styles.title}>NearUs</Text>
            <Text style={styles.tagline}>Even miles apart,{'\n'}you’re close.</Text>
            <Text style={styles.subtitle}>
              {inviteParam
                ? 'You’ve been invited to join a private NearUs space.'
                : 'A calm, private space built for just the two of you.'}
            </Text>
          </View>
        </View>

        {/* Quiet Feature List */}
        <View style={styles.featureCard}>
          {HIGHLIGHTS.map((item, idx) => (
            <View key={item.title} style={[styles.featureRow, idx === HIGHLIGHTS.length - 1 && styles.featureLast]}>
              <View style={styles.featureIcon}>
                <Ionicons name={item.icon} size={18} color={colors.accent} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.featureTitle}>{item.title}</Text>
                <Text style={styles.featureDesc}>{item.desc}</Text>
              </View>
            </View>
          ))}
        </View>

        {/* Actions */}
        <View style={styles.actions}>
          <ScalePressable
            accessibilityRole="button"
            onPress={goSignUp}
            containerStyle={styles.fullWidth}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>Get started</Text>
          </ScalePressable>
          <ScalePressable
            accessibilityRole="button"
            onPress={goSignIn}
            containerStyle={styles.fullWidth}
            style={styles.neutralBtn}
          >
            <Text style={styles.neutralBtnText}>I already have an account</Text>
          </ScalePressable>
          <Text style={styles.privacy}>Private by default · revocable anytime</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  topGlow: { position: 'absolute', top: 0, left: 0, right: 0 },
  content: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
    gap: 24,
  },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { alignSelf: 'stretch' },

  hero: {
    alignItems: 'center',
    gap: 18,
    marginTop: 12,
  },
  heroCopy: {
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13.5,
    fontWeight: '600',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  tagline: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '700',
    letterSpacing: -0.8,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 14.5,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 290,
  },

  featureCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  featureLast: { borderBottomWidth: 0 },
  featureIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  featureDesc: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    marginTop: 1,
  },

  actions: { gap: 10 },
  primaryBtn: {
    width: '100%',
    height: 50,
    borderRadius: 15,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  neutralBtn: {
    width: '100%',
    height: 50,
    borderRadius: 15,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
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
  privacy: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
});
