import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { AuthField } from '@/components/AuthField';
import { PrimaryButton } from '@/components/PrimaryButton';
import { supabase } from '@/services/supabase';
import { colors, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';

export default function SignInScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { width } = useWindowDimensions();

  async function signIn() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) return Alert.alert('Details needed', 'Enter your email and password to continue.');
    if (!supabase) return Alert.alert('Setup required', 'Add your Supabase URL and anon key to .env, then restart the app.');
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
      if (error) return Alert.alert('Could not sign in', error.message);
      router.replace(invite ? { pathname: '/(tabs)', params: { invite } } : '/(tabs)');
    } catch (error) { Alert.alert('Could not sign in', error instanceof Error ? error.message : 'Check your connection and try again.'); }
    finally { setLoading(false); }
  }

  async function resetPassword() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return Alert.alert('Email needed', 'Enter your email address first.');
    if (!supabase) return Alert.alert('Setup required', 'Configure Supabase before requesting a password reset.');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail);
      if (error) Alert.alert('Could not send reset email', error.message);
      else Alert.alert('Check your inbox', 'If an account exists for this address, Supabase will send a password reset link.');
    } catch (error) { Alert.alert('Could not send reset email', error instanceof Error ? error.message : 'Check your connection and try again.'); }
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: width < 360 ? 16 : 24, paddingTop: width < 380 ? 22 : 34 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.page}>
        <View style={styles.brand}>
          <View style={styles.mark}><View style={styles.dot} /><View style={styles.dot} /></View>
          <View><Text style={styles.wordmark}>NearUs<Text style={styles.wordmarkDot}>.</Text></Text><Text style={styles.tagline}>ALWAYS CLOSE. ALWAYS BY CHOICE.</Text></View>
        </View>
        <View style={styles.form}>
          <View style={styles.intro}><Text style={styles.kicker}>WELCOME BACK</Text><Text style={styles.title}>Stay close.</Text><Text style={styles.subtitle}>Sign in to your private space together.</Text></View>
          <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <AuthField label="Password" value={password} onChangeText={setPassword} placeholder="Your password" secureTextEntry autoCapitalize="none" />
          <Text onPress={resetPassword} accessibilityRole="button" style={styles.reset}>Forgot password?</Text>
          <PrimaryButton onPress={signIn} loading={loading}>Sign in</PrimaryButton>
          <View style={styles.separator}><View style={styles.line} /><Text style={styles.or}>YOUR SPACE IS WAITING</Text><View style={styles.line} /></View>
          <View style={styles.footer}><Text style={styles.footerText}>New to NearUs? </Text><Link href="/(auth)/sign-up" style={styles.link}>Create an account</Link></View>
        </View>
        <Text style={styles.privacy}>Your relationship, your boundaries. Sharing is always your choice.</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingBottom: 20, alignItems: 'center' },
  page: { width: '100%', maxWidth: 520, flex: 1, justifyContent: 'center' },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 13, marginBottom: 24 },
  mark: { height: 44, width: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 25, height: 25, borderRadius: 20, borderWidth: 2.5, borderColor: colors.accent, marginHorizontal: -3 },
  wordmark: { color: colors.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.6, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  wordmarkDot: { color: colors.lime },
  tagline: { color: colors.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 1.1, marginTop: 3, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  form: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: 22, gap: spacing.md, shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 3 },
  intro: { gap: 7, marginBottom: 4 },
  kicker: { color: colors.lime, fontSize: 10, fontWeight: '800', letterSpacing: 1.6, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  title: { color: colors.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.8, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  subtitle: { color: colors.textMuted, fontSize: 14, lineHeight: 21, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  reset: { color: colors.accent, fontSize: 13, fontWeight: '700', alignSelf: 'flex-end', paddingVertical: 2, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  separator: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 2 },
  line: { height: 1, flex: 1, backgroundColor: colors.border },
  or: { color: colors.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 0.8, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  footer: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 1 },
  footerText: { color: colors.textMuted, fontSize: 13, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  link: { color: colors.lime, fontSize: 13, fontWeight: '700', fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  privacy: { color: colors.textMuted, textAlign: 'center', fontSize: 11, lineHeight: 17, marginTop: 20, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
});
