import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { AuthField } from '@/components/AuthField';
import { PrimaryButton } from '@/components/PrimaryButton';
import { supabase } from '@/services/supabase';
import { colors, spacing } from '@/theme/tokens';

export default function SignInScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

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
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <View style={styles.mark}><View style={styles.dot} /><View style={styles.dot} /></View>
          <Text style={styles.wordmark}>NearUs</Text>
          <Text style={styles.tagline}>Always close. Always by choice.</Text>
        </View>
        <View style={styles.form}>
          <Text style={styles.title}>Welcome back</Text>
          <Text style={styles.subtitle}>Sign in to your private space together.</Text>
          <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <AuthField label="Password" value={password} onChangeText={setPassword} placeholder="Your password" secureTextEntry autoCapitalize="none" />
          <Text onPress={resetPassword} accessibilityRole="button" style={styles.reset}>Forgot password?</Text>
          <PrimaryButton onPress={signIn} loading={loading}>Sign in</PrimaryButton>
          <View style={styles.footer}><Text style={styles.footerText}>New to NearUs? </Text><Link href="/(auth)/sign-up" style={styles.link}>Create an account</Link></View>
        </View>
        <Text style={styles.privacy}>Your relationship, your boundaries. Sharing is always your choice.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 72, paddingBottom: 28, justifyContent: 'space-between' },
  brand: { alignItems: 'center', gap: 8 },
  mark: { height: 48, width: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0 },
  dot: { width: 27, height: 27, borderRadius: 20, borderWidth: 3, borderColor: colors.accent, marginHorizontal: -3 },
  wordmark: { color: colors.text, fontSize: 25, fontWeight: '700', letterSpacing: 0.4 },
  tagline: { color: colors.textMuted, fontSize: 14 },
  form: { gap: spacing.md, marginTop: 54 },
  title: { color: colors.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.7 },
  subtitle: { color: colors.textMuted, fontSize: 15, marginTop: -8, marginBottom: spacing.sm },
  reset: { color: colors.accent, fontSize: 14, fontWeight: '600', alignSelf: 'flex-end', paddingVertical: 4 },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: spacing.sm },
  footerText: { color: colors.textMuted, fontSize: 14 },
  link: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  privacy: { color: colors.textMuted, textAlign: 'center', fontSize: 12, lineHeight: 18, marginTop: 48 },
});
