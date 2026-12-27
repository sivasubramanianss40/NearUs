import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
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
import { z } from 'zod';
import { AuthField } from '@/components/AuthField';
import { NearUsLogo, ScalePressable } from '@/components/ui/UiBundle';
import { supabase } from '@/services/supabase';
import { tapHaptic } from '@/services/haptics';
import { colors, fontFamily } from '@/theme/tokens';
import { Alert } from '@/services/alert';

const registrationSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(80, 'Keep your name under 80 characters.'),
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(8, 'Use at least 8 characters.'),
});

export default function SignUpScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const inviteParam = typeof invite === 'string' && invite.trim() ? invite.trim() : undefined;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<TextInput | null>(null);
  const passwordRef = useRef<TextInput | null>(null);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const passwordReady = password.length >= 8;

  async function createAccount() {
    if (loading) return;
    const result = registrationSchema.safeParse({ name, email: email.toLowerCase(), password });
    if (!result.success) {
      return Alert.alert('Check your details', result.error.issues[0]?.message ?? 'Enter a valid email and password.');
    }
    if (!supabase) {
      return Alert.alert('Setup required', 'Add your Supabase URL and anon key to .env, then restart the app.');
    }
    tapHaptic();
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: result.data.email,
        password: result.data.password,
        options: { data: { display_name: result.data.name } },
      });
      if (error) return Alert.alert('Could not create account', error.message);
      if (data.session) {
        router.replace(inviteParam ? { pathname: '/(tabs)', params: { invite: inviteParam } } : '/(tabs)');
      } else {
        Alert.alert(
          'Verify your email',
          'Open the verification link sent to your email, then return to sign in.',
          [{ text: 'Got it', onPress: () => router.replace(inviteParam ? { pathname: '/(auth)/sign-in', params: { invite: inviteParam } } : '/(auth)/sign-in') }],
        );
      }
    } catch (error) {
      Alert.alert('Could not create account', error instanceof Error ? error.message : 'Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.root}>
      <Svg style={styles.topGlow} width="100%" height={220} pointerEvents="none">
        <Defs>
          <LinearGradient id="signUpGlow" x1="50%" y1="0%" x2="50%" y2="100%">
            <Stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.12" />
            <Stop offset="100%" stopColor="#09100F" stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="220" fill="url(#signUpGlow)" />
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
              <Text style={styles.title}>Create your account</Text>
              <Text style={styles.subtitle}>
                {inviteParam
                  ? 'Finish signing up to accept your NearUs invitation.'
                  : 'Pairing is always mutual and private.'}
              </Text>
            </View>

            <View style={styles.card}>
              <AuthField
                label="Display name"
                icon="person-outline"
                value={name}
                onChangeText={setName}
                placeholder="How your partner knows you"
                autoCapitalize="sentences"
                autoComplete="name"
                maxLength={80}
                returnKeyType="next"
                onSubmitEditing={() => emailRef.current?.focus()}
              />
              <AuthField
                label="Email"
                icon="mail-outline"
                inputRef={emailRef}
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
                placeholder="At least 8 characters"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="new-password"
                returnKeyType="done"
                onSubmitEditing={() => void createAccount()}
              />

              <View style={styles.hintRow}>
                <Ionicons
                  name={passwordReady ? 'checkmark-circle' : 'ellipse-outline'}
                  size={14}
                  color={passwordReady ? colors.accent : colors.textSubtle}
                />
                <Text style={[styles.hintText, passwordReady && styles.hintTextReady]}>
                  At least 8 characters
                </Text>
              </View>

              <ScalePressable
                accessibilityRole="button"
                disabled={loading}
                onPress={() => void createAccount()}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                {loading ? (
                  <ActivityIndicator color={colors.accent} />
                ) : (
                  <Text style={styles.primaryBtnText}>Create account</Text>
                )}
              </ScalePressable>
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerText}>Already have an account? </Text>
              <Link
                href={inviteParam ? { pathname: '/(auth)/sign-in', params: { invite: inviteParam } } : '/(auth)/sign-in'}
                style={styles.link}
              >
                Sign in
              </Link>
            </View>

            <Text style={styles.privacy}>You control what you share and can revoke anytime</Text>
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
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -4 },
  hintText: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12 },
  hintTextReady: { color: colors.accent },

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
