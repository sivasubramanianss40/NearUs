import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { AuthField } from '@/components/AuthField';
import { NearUsLogo, ScalePressable } from '@/components/ui/UiBundle';
import { supabase } from '@/services/supabase';
import { logSecurityEvent } from '@/services/security';
import { tapHaptic } from '@/services/haptics';
import { colors, fontFamily } from '@/theme/tokens';
import { Alert } from '@/services/alert';

export default function SignInScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const inviteParam = typeof invite === 'string' && invite.trim() ? invite.trim() : undefined;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const passwordRef = useRef<TextInput | null>(null);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  async function signIn() {
    if (loading) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      return Alert.alert('Details needed', 'Enter your email and password to continue.');
    }
    if (!supabase) {
      return Alert.alert('Setup required', 'Add your Supabase URL and anon key to .env, then restart the app.');
    }
    tapHaptic();
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
      if (error) return Alert.alert('Could not sign in', error.message);
      Keyboard.dismiss();
      void logSecurityEvent('sign_in');
      router.replace(inviteParam ? { pathname: '/(tabs)', params: { invite: inviteParam } } : '/(tabs)');
    } catch (error) {
      Alert.alert('Could not sign in', error instanceof Error ? error.message : 'Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  async function resetPassword() {
    if (resetting) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return Alert.alert('Email needed', 'Enter your email address first.');
    if (!supabase) return Alert.alert('Setup required', 'Configure Supabase before requesting a password reset.');
    tapHaptic();
    setResetting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail);
      if (error) Alert.alert('Could not send reset email', error.message);
      else Alert.alert('Check your inbox', 'If an account exists for this address, you’ll receive a password reset link.');
    } catch (error) {
      Alert.alert('Could not send reset email', error instanceof Error ? error.message : 'Check your connection and try again.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <View style={styles.root}>
      <Svg style={styles.topGlow} width="100%" height={220} pointerEvents="none">
        <Defs>
          <LinearGradient id="signInGlow" x1="50%" y1="0%" x2="50%" y2="100%">
            <Stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.12" />
            <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="220" fill="url(#signInGlow)" />
      </Svg>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            {
              paddingHorizontal: width < 360 ? 16 : 22,
              paddingTop: Math.max(insets.top + 12, 24),
              paddingBottom: Math.max(insets.bottom + 24, 30),
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.page}>
            {router.canGoBack() ? (
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel="Back"
                onPress={() => { tapHaptic(); if (router.canGoBack()) router.back(); else router.replace('/(auth)/welcome'); }}
                style={styles.backBtn}
              >
                <Ionicons name="chevron-back" size={20} color={colors.text} />
              </ScalePressable>
            ) : null}

            <View style={styles.brand}>
              <NearUsLogo size={62} />
              <Text style={styles.wordmark}>NearUs</Text>
              <Text style={styles.title}>Welcome back</Text>
              <Text style={styles.subtitle}>
                {inviteParam
                  ? 'Sign in to accept your NearUs invitation.'
                  : 'Sign in to your private space together.'}
              </Text>
            </View>

            <View style={styles.card}>
              <AuthField
                label="Email"
                icon="mail-outline"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
              />
              <AuthField
                label="Password"
                icon="lock-closed-outline"
                inputRef={passwordRef}
                value={password}
                onChangeText={setPassword}
                placeholder="Your password"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="password"
                returnKeyType="done"
                onSubmitEditing={() => void signIn()}
              />

              <Pressable accessibilityRole="button" onPress={() => void resetPassword()} style={styles.resetWrap} hitSlop={8}>
                <Text style={[styles.reset, resetting && styles.disabled]}>
                  {resetting ? 'Sending reset link…' : 'Forgot password?'}
                </Text>
              </Pressable>

              <ScalePressable
                accessibilityRole="button"
                disabled={loading}
                onPress={() => void signIn()}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                {loading ? (
                  <ActivityIndicator color={colors.accent} />
                ) : (
                  <Text style={styles.primaryBtnText}>Sign in</Text>
                )}
              </ScalePressable>
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerText}>New to NearUs? </Text>
              <Link
                href={inviteParam ? { pathname: '/(auth)/sign-up', params: { invite: inviteParam } } : '/(auth)/sign-up'}
                style={styles.link}
              >
                Create an account
              </Link>
            </View>

            <Text style={styles.privacy}>Private by default · always your choice</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  topGlow: { position: 'absolute', top: 0, left: 0, right: 0 },
  flex: { flex: 1 },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexGrow: 1, alignItems: 'center' },
  page: { width: '100%', maxWidth: 440, flex: 1, justifyContent: 'center', gap: 20 },

  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
    overflow: 'hidden',
  },

  brand: { alignItems: 'center', gap: 6 },
  wordmark: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginTop: 4,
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
    fontSize: 14,
    textAlign: 'center',
  },

  card: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 14,
  },
  resetWrap: { alignSelf: 'flex-end', minHeight: 32, justifyContent: 'center', marginTop: -4 },
  reset: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 13, fontWeight: '500' },
  disabled: { opacity: 0.5 },

  primaryBtn: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.40)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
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

  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    minHeight: 40,
  },
  footerText: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 14 },
  link: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 14, fontWeight: '600' },
  privacy: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    textAlign: 'center',
  },
});
