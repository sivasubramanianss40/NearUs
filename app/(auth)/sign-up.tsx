import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { z } from 'zod';
import { AuthField } from '@/components/AuthField';
import { PrimaryButton } from '@/components/PrimaryButton';
import { supabase } from '@/services/supabase';
import { colors, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';

const registrationSchema = z.object({ name: z.string().trim().min(1, 'Enter your name.').max(80, 'Keep your name under 80 characters.'), email: z.string().trim().email(), password: z.string().min(8, 'Use at least 8 characters.') });

export default function SignUpScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { width } = useWindowDimensions();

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
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: width < 360 ? 16 : 24, paddingTop: width < 380 ? 22 : 34 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.page}>
        <View style={styles.brand}>
          <View style={styles.mark}><View style={styles.dot} /><View style={styles.dot} /></View>
          <View><Text style={styles.wordmark}>NearUs<Text style={styles.wordmarkDot}>.</Text></Text><Text style={styles.tagline}>A LITTLE CLOSER, AT YOUR OWN PACE</Text></View>
        </View>
        <View style={styles.form}>
          <View style={styles.intro}><Text style={styles.kicker}>START WITH YOU</Text><Text style={styles.title}>Make it yours.</Text><Text style={styles.subtitle}>Create your account. Pairing is always mutual.</Text></View>
          <AuthField label="Display name" value={name} onChangeText={setName} placeholder="How your partner knows you" autoCapitalize="sentences" />
          <AuthField label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <AuthField label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry autoCapitalize="none" />
          <PrimaryButton onPress={createAccount} loading={loading}>Create account</PrimaryButton>
          <View style={styles.separator}><View style={styles.line} /><Text style={styles.or}>YOU SET THE PACE</Text><View style={styles.line} /></View>
          <View style={styles.footer}><Text style={styles.footerText}>Already have an account? </Text><Link href="/(auth)/sign-in" style={styles.link}>Sign in</Link></View>
        </View>
        <Text style={styles.privacy}>We’ll only use your information to provide NearUs. You control what you share.</Text>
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
  separator: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 2 },
  line: { height: 1, flex: 1, backgroundColor: colors.border },
  or: { color: colors.textMuted, fontSize: 9, fontWeight: '700', letterSpacing: 0.8, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  footer: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 1 },
  footerText: { color: colors.textMuted, fontSize: 13, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  link: { color: colors.lime, fontSize: 13, fontWeight: '700', fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  privacy: { color: colors.textMuted, textAlign: 'center', fontSize: 11, lineHeight: 17, marginTop: 20, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
});
