import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { z } from 'zod';
import { AuthField } from '@/components/AuthField';
import { PrimaryButton } from '@/components/PrimaryButton';
import { supabase } from '@/services/supabase';
import { colors, spacing } from '@/theme/tokens';

const registrationSchema = z.object({ name: z.string().trim().min(1, 'Enter your name.').max(80, 'Keep your name under 80 characters.'), email: z.string().trim().email(), password: z.string().min(8, 'Use at least 8 characters.') });

export default function SignUpScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  async function createAccount() {
    const result = registrationSchema.safeParse({ name, email: email.toLowerCase(), password });
    if (!result.success) return Alert.alert('Check your details', result.error.issues[0]?.message ?? 'Enter a valid email and password.');
    if (!supabase) return Alert.alert('Setup required', 'Add your Supabase URL and anon key to .env, then restart the app.');
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({ email: result.data.email, password: result.data.password, options: { data: { display_name: result.data.name } } });
      if (error) return Alert.alert('Could not create account', error.message);
      if (data.session) router.replace(invite ? { pathname: '/(tabs)', params: { invite } } : '/(tabs)');
      else Alert.alert('Verify your email', 'Open the verification link sent to your email, then return to sign in.', [{ text: 'Got it', onPress: () => router.replace(invite ? { pathname: '/(auth)/sign-in', params: { invite } } : '/(auth)/sign-in') }]);
    } catch (error) { Alert.alert('Could not create account', error instanceof Error ? error.message : 'Check your connection and try again.'); }
    finally { setLoading(false); }
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}><Text style={styles.wordmark}>NearUs</Text><Text style={styles.tagline}>A little closer, at your own pace.</Text></View>
        <View style={styles.form}>
          <Text style={styles.title}>Create your account</Text>
          <Text style={styles.subtitle}>Your own account comes first. Pairing is always mutual.</Text>
          <AuthField label="Display name" value={name} onChangeText={setName} placeholder="How your partner knows you" autoCapitalize="sentences" />
          <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <AuthField label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry autoCapitalize="none" />
          <PrimaryButton onPress={createAccount} loading={loading}>Create account</PrimaryButton>
          <View style={styles.footer}><Text style={styles.footerText}>Already have an account? </Text><Link href="/(auth)/sign-in" style={styles.link}>Sign in</Link></View>
        </View>
        <Text style={styles.privacy}>We’ll only use your information to provide NearUs. You control what you share.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 72, paddingBottom: 28, justifyContent: 'space-between' },
  brand: { alignItems: 'center', gap: 8 },
  wordmark: { color: colors.text, fontSize: 25, fontWeight: '700', letterSpacing: 0.4 },
  tagline: { color: colors.textMuted, fontSize: 14 },
  form: { gap: spacing.md, marginTop: 70 },
  title: { color: colors.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.7 },
  subtitle: { color: colors.textMuted, fontSize: 15, marginTop: -8, marginBottom: spacing.sm, lineHeight: 22 },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: spacing.sm },
  footerText: { color: colors.textMuted, fontSize: 14 },
  link: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  privacy: { color: colors.textMuted, textAlign: 'center', fontSize: 12, lineHeight: 18, marginTop: 48 },
});
