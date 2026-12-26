import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { supabase } from '@/services/supabase';
import { registerPushDevice, unregisterPushDevice } from '@/services/notifications';
import { acceptInvitation, createInvitation, endPairing, loadPairing, loadRecentHeartbeats, rejectInvitation, sendHeartbeat, type HeartbeatEvent, type HeartbeatType, type PairingInvitation } from '@/services/pairing';
import { colors, radius, spacing } from '@/theme/tokens';
import { setWidgetDetailsEnabled, updateNearUsWidget } from '@/services/widget';
import { Alert } from '@/services/alert';

type Profile = { display_name: string; avatar_url: string | null };

export default function HomeScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const [userId, setUserId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [partnerName, setPartnerName] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [heartbeats, setHeartbeats] = useState<HeartbeatEvent[]>([]);
  const [invitation, setInvitation] = useState<PairingInvitation | null>(null);
  const [inviteCode, setInviteCode] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const { width } = useWindowDimensions();
  const pulse = useRef(new Animated.Value(0.94)).current;
  const horizontalPadding = width < 360 ? 16 : width > 720 ? 32 : 22;

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const user = authData.user;
      if (!user) return;
      setUserId(user.id);
      const { data: profile, error: profileError } = await supabase.from('profiles').select('display_name,avatar_url').eq('id', user.id).single();
      if (profileError) throw profileError;
      const currentProfile = profile as Profile;
      setName(currentProfile.display_name);
      setSavedName(currentProfile.display_name);
      const currentPairing = await loadPairing(user.id);
      setPartnerName(currentPairing?.partner.display_name ?? null);
      setCoupleId(currentPairing?.pairing.id ?? null);
      setHeartbeats(currentPairing ? await loadRecentHeartbeats(currentPairing.pairing.id) : []);
      if (!currentPairing) setInvitation(null);
    } catch (error) {
      Alert.alert('Could not load your account', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (typeof invite === 'string') setInviteCode(invite); }, [invite]);

  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1.04, duration: 1900, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.94, duration: 1900, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  useEffect(() => {
    const last = heartbeats[0];
    const latest = last ? `${last.event_type.replaceAll('_', ' ')} · ${new Date(last.created_at).toLocaleDateString()}` : 'A little closer, every day';
    void updateNearUsWidget(partnerName ?? '', latest).catch((error) => console.warn('NearUs widget update failed', error));
  }, [partnerName, heartbeats]);

  useEffect(() => {
    if (!userId) return;
    if (!partnerName) {
      void unregisterPushDevice().catch((error) => console.warn('NearUs device revocation failed', error));
      return;
    }
    void registerPushDevice().catch((error) => {
      console.warn('NearUs push registration failed', error);
    });
  }, [userId, partnerName]);

  useEffect(() => {
    if (!coupleId) return;
    const refreshMessages = () => loadRecentHeartbeats(coupleId).then(setHeartbeats).catch(() => undefined);
    const timer = setInterval(refreshMessages, 30_000);
    return () => clearInterval(timer);
  }, [coupleId]);

  async function saveProfile() {
    if (!supabase || !userId) return;
    const displayName = name.trim();
    if (!displayName || displayName.length > 80) return Alert.alert('Check your name', 'Use between 1 and 80 characters.');
    setBusy(true);
    try {
      const { error } = await supabase.from('profiles').update({ display_name: displayName }).eq('id', userId);
      if (error) throw error;
      setName(displayName); setSavedName(displayName); Alert.alert('Profile saved', 'Your display name has been updated.');
    } catch (error) { Alert.alert('Could not save profile', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function makeInvitation() {
    setBusy(true);
    try {
      const created = await createInvitation();
      if (!created) throw new Error('The server did not return an invitation code.');
      setInvitation(created);
    } catch (error) {
      Alert.alert('Could not create invitation', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function joinWithCode() {
    const code = inviteCode.trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$/.test(code)) return Alert.alert('Check the code', 'Enter the invitation code in the format 12345678-abcd-1234.');
    setBusy(true);
    try {
      await acceptInvitation(code);
      setInviteCode('');
      setInvitation(null);
      await refresh();
      Alert.alert('You’re paired', 'Your partner’s profile is now visible in NearUs.');
    } catch (error) {
      Alert.alert('Could not accept invitation', error instanceof Error ? error.message : 'Please check the code and try again.');
    } finally { setBusy(false); }
  }

  async function declineInvitation() {
    const code = inviteCode.trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}$/.test(code)) return Alert.alert('Check the code', 'Enter the invitation code you want to decline.');
    setBusy(true);
    try {
      await rejectInvitation(code);
      setInviteCode('');
      Alert.alert('Invitation declined', 'That code can no longer be used.');
    } catch (error) {
      Alert.alert('Could not decline invitation', error instanceof Error ? error.message : 'Please check the code and try again.');
    } finally { setBusy(false); }
  }

  async function sendConnectionMessage(kind: HeartbeatType, message?: string) {
    if (kind === 'custom' && !message?.trim()) return Alert.alert('Write a message', 'Custom messages can be up to 240 characters.');
    setBusy(true);
    try {
      const { delivery } = await sendHeartbeat(kind, message?.trim());
      setCustomMessage('');
      let historyFailed = false;
      if (coupleId) {
        try { setHeartbeats(await loadRecentHeartbeats(coupleId)); }
        catch { historyFailed = true; }
      }
      if (delivery.delivery_error) {
        Alert.alert('Message saved', `The push could not be confirmed: ${delivery.delivery_error}`);
      } else if (delivery.sent === 0) {
        const reason = delivery.suppressed === 'no_registered_devices'
          ? 'Your partner has not registered a push enabled device yet.'
          : delivery.suppressed === 'disabled'
            ? 'Your partner has disabled heartbeat notifications.'
            : delivery.suppressed === 'quiet_hours'
              ? 'Your partner has quiet hours enabled. The message is saved and no push was sent.'
            : 'The push provider did not confirm delivery.';
        Alert.alert('Message saved', `${reason} Your message is still in the recent list.`);
      } else if (historyFailed) Alert.alert('Message sent', 'The message was saved, but the recent list could not refresh.');
    } catch (error) {
      Alert.alert('Could not send message', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  function confirmUnpair() {
    Alert.alert('End pairing?', 'This immediately ends shared access for both accounts. Either person can create a new invitation later.', [
      { text: 'Keep pairing', style: 'cancel' },
      { text: 'End pairing', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await endPairing(); setPartnerName(null); setCoupleId(null); setHeartbeats([]); setInvitation(null); }
        catch (error) { Alert.alert('Could not end pairing', error instanceof Error ? error.message : 'Please try again.'); }
        finally { setBusy(false); }
      } },
    ]);
  }

  async function signOut() {
    if (!supabase) return;
    try {
      await setWidgetDetailsEnabled(false);
      await unregisterPushDevice();
      const { error } = await supabase.auth.signOut();
      if (error) Alert.alert('Could not sign out', error.message);
      else router.replace('/(auth)/sign-in');
    } catch (error) { Alert.alert('Could not sign out', error instanceof Error ? error.message : 'Reconnect to the internet and try again.'); }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingHorizontal: horizontalPadding }]} keyboardShouldPersistTaps="handled">
      <View style={[styles.page, width > 760 && styles.widePage]}>
      <View style={styles.top}><View><Text style={styles.kicker}>YOUR PRIVATE SPACE</Text><Text style={styles.brand}>NearUs<Text style={styles.brandDot}>.</Text></Text></View><Pressable style={styles.signOut} onPress={signOut} accessibilityRole="button"><Text style={styles.action}>Sign out</Text></Pressable></View>
      {loading ? <ActivityIndicator style={styles.loader} color={colors.accent} /> : <>
        <View style={styles.hero}>
          <Animated.View style={[styles.orbit, { transform: [{ scale: pulse }] }]}><View style={styles.orbitRing}><View style={styles.orbitDot} /></View><View style={styles.orbitDotSmall} /></Animated.View>
          <Text style={styles.heroKicker}>{partnerName ? 'CONNECTED, ON YOUR TERMS' : 'A SPACE THAT BELONGS TO YOU'}</Text>
          <Text style={styles.greeting}>You’re here{name ? `, ${name}` : ''}.</Text>
          <Text style={styles.message}>{partnerName ? `A quiet little space for you and ${partnerName}. Private by choice, close by heart.` : 'Your private space is ready. Invite someone only when you both choose to.'}</Text>
          <View style={styles.privacyPill}><View style={styles.statusDot} /><Text style={styles.privacyText}>PRIVATE BY DEFAULT</Text></View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your profile</Text>
          <Text style={styles.label}>Display name</Text>
          <TextInput value={name} onChangeText={setName} maxLength={80} accessibilityLabel="Display name" style={styles.input} returnKeyType="done" />
          <ActionButton label="Save profile" onPress={saveProfile} disabled={busy || name.trim() === savedName} loading={busy && name.trim() !== savedName} />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your connection</Text>
          {partnerName ? <>
            <View style={styles.pairedRow}><View style={styles.statusDot} /><Text style={styles.cardBody}>Paired with {partnerName}</Text></View>
            <ActionButton label="End pairing" onPress={confirmUnpair} quiet disabled={busy} />
          </> : <>
            <Text style={styles.cardBody}>Pairing takes two people. Share a short lived code with someone you trust, or enter the code they shared with you.</Text>
            <ActionButton label="Create invitation code" onPress={makeInvitation} disabled={busy} loading={busy} />
            {invitation ? <View style={styles.codeBox}>
              <Text style={styles.codeLabel}>Share this code privately · expires in 24 hours</Text>
              <Text selectable style={styles.code}>{invitation.invitation_code}</Text>
              <Text style={styles.expiry}>Expires {new Date(invitation.invitation_expires_at).toLocaleString()}</Text>
              <Pressable accessibilityRole="button" onPress={() => Share.share({ message: `Join me on NearUs with this invitation code: ${invitation.invitation_code}. It expires ${new Date(invitation.invitation_expires_at).toLocaleString()}. Open ${`nearus://join?code=${encodeURIComponent(invitation.invitation_code)}`}` })}><Text style={styles.action}>Share invitation</Text></Pressable>
            </View> : null}
            <View style={styles.divider} />
            <Text style={styles.label}>Have an invitation?</Text>
            <TextInput value={inviteCode} onChangeText={setInviteCode} placeholder="12345678-abcd-1234" placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} maxLength={18} accessibilityLabel="Invitation code" style={styles.input} />
            <View style={styles.codeActions}>
              <ActionButton label="Accept invitation" onPress={joinWithCode} disabled={busy || !inviteCode.trim()} loading={busy && !!inviteCode.trim()} quiet />
              <Pressable accessibilityRole="button" disabled={busy || !inviteCode.trim()} onPress={declineInvitation} style={styles.declineButton}>
                <Text style={[styles.declineText, (!inviteCode.trim() || busy) && styles.disabledText]}>Decline</Text>
              </Pressable>
            </View>
          </>}
        </View>

        {partnerName && coupleId ? <View style={styles.card}>
          <Text style={styles.cardTitle}>Send a little closeness</Text>
          <Text style={styles.cardBody}>A small note with no reply expected.</Text>
          <View style={styles.heartbeatGrid}>
            <HeartButton label="Thinking of you" icon="♡" onPress={() => sendConnectionMessage('thinking_of_you')} disabled={busy} />
            <HeartButton label="Sending a hug" icon="〰" onPress={() => sendConnectionMessage('hug')} disabled={busy} />
            <HeartButton label="Sending a kiss" icon="♥" onPress={() => sendConnectionMessage('kiss')} disabled={busy} />
            <HeartButton label="Good morning" icon="☀" onPress={() => sendConnectionMessage('good_morning')} disabled={busy} />
            <HeartButton label="Good night" icon="☾" onPress={() => sendConnectionMessage('good_night')} disabled={busy} />
            <HeartButton label="Missing you" icon="♡" onPress={() => sendConnectionMessage('missing_you')} disabled={busy} />
          </View>
          <TextInput value={customMessage} onChangeText={setCustomMessage} maxLength={240} accessibilityLabel="Custom affection message" placeholder="Write a little note…" placeholderTextColor={colors.textMuted} style={styles.input} />
          <ActionButton label="Send custom note" onPress={() => sendConnectionMessage('custom', customMessage)} disabled={busy || !customMessage.trim()} quiet />
          {heartbeats.length ? <View style={styles.recentList}>
            <Text style={styles.label}>Recent messages</Text>
            {heartbeats.slice(0, 4).map((event) => {
              const fromMe = event.sender_id === userId;
              const wording = event.event_type === 'thinking_of_you' ? 'is thinking of you' : event.event_type === 'hug' ? 'sent a hug' : event.event_type === 'kiss' ? 'sent a kiss' : event.event_type === 'good_morning' ? 'said good morning' : event.event_type === 'good_night' ? 'said good night' : event.event_type === 'missing_you' ? 'misses you' : event.message ?? 'sent a note';
              return <View key={event.id} style={styles.recentRow}>
                <Text style={styles.recentText}>{event.event_type === 'custom' ? `${fromMe ? 'You' : partnerName}: ${wording}` : fromMe ? `You ${wording}` : `${partnerName} ${wording}`}</Text>
                <Text style={styles.recentTime}>{new Date(event.created_at).toLocaleDateString()}</Text>
              </View>;
            })}
          </View> : null}
        </View> : null}

        <Pressable accessibilityRole="button" onPress={() => router.push('/emergency')} style={styles.emergencyButton}><Text style={styles.emergencyText}>Emergency · Open safety controls</Text></Pressable>

        <Text style={styles.privacy}>Location and other sensitive sharing stay off until you choose to enable them.</Text>
      </>}
      </View>
    </ScrollView>
  );
}

function HeartButton({ label, icon, onPress, disabled }: { label: string; icon: string; onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.heartButton, disabled && styles.disabled, pressed && styles.pressed]}>
    <Text style={styles.heartIcon}>{icon}</Text><Text style={styles.heartLabel}>{label}</Text>
  </Pressable>;
}

function ActionButton({ label, onPress, quiet = false, disabled = false, loading = false }: { label: string; onPress: () => void; quiet?: boolean; disabled?: boolean; loading?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled || loading} onPress={onPress} style={({ pressed }) => [styles.button, quiet && styles.quietButton, (disabled || loading) && styles.disabled, pressed && styles.pressed]}>
    {loading ? <ActivityIndicator color={quiet ? colors.accent : colors.background} /> : <Text style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text>}
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: 18, paddingBottom: 36 },
  page: { width: '100%', alignSelf: 'center' },
  widePage: { maxWidth: 660 },
  top: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  kicker: { color: colors.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 1.4, marginBottom: 3 },
  brand: { color: colors.text, fontSize: 25, fontWeight: '800', letterSpacing: -0.5 },
  brandDot: { color: colors.lime },
  signOut: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  action: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  loader: { marginTop: 120 },
  hero: { alignItems: 'center', paddingTop: 26, paddingBottom: 25, paddingHorizontal: 18, backgroundColor: colors.surface, borderRadius: 30, borderWidth: 1, borderColor: colors.border, marginTop: 14, overflow: 'hidden' },
  orbit: { width: 88, height: 88, borderRadius: 44, borderWidth: 1, borderColor: colors.accentDeep, alignItems: 'center', justifyContent: 'center', marginBottom: 17, backgroundColor: colors.input },
  orbitRing: { width: 52, height: 52, borderRadius: 26, borderWidth: 1, borderColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  orbitDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.lime },
  orbitDotSmall: { position: 'absolute', right: 8, top: 11, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.accent },
  heroKicker: { color: colors.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.5, marginBottom: 7 },
  greeting: { color: colors.text, fontSize: 28, fontWeight: '700', textAlign: 'center', letterSpacing: -0.6 },
  message: { color: colors.textMuted, fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 360, marginTop: 9 },
  privacyPill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.surfaceRaised, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8, marginTop: 18 },
  privacyText: { color: colors.text, fontSize: 9, fontWeight: '700', letterSpacing: 1 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, marginTop: spacing.md, borderWidth: 1, borderColor: colors.border, gap: spacing.md, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 2 },
  cardTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  cardBody: { flex: 1, color: colors.textMuted, fontSize: 14, lineHeight: 21 },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginBottom: -8 },
  input: { minHeight: 52, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.input, paddingHorizontal: spacing.md, color: colors.text, fontSize: 16 },
  button: { minHeight: 50, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent, borderRadius: radius.md, paddingHorizontal: spacing.lg },
  quietButton: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  disabled: { opacity: 0.5 },
  pressed: { transform: [{ scale: 0.985 }] },
  buttonText: { color: colors.background, fontSize: 15, fontWeight: '700' },
  quietText: { color: colors.text },
  pairedRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heartbeatGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  heartButton: { width: '47%', minHeight: 84, borderRadius: radius.md, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 8 },
  heartIcon: { color: colors.lime, fontSize: 23, fontWeight: '700' },
  heartLabel: { color: colors.text, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  recentList: { gap: 10, paddingTop: spacing.sm },
  recentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  recentText: { flex: 1, color: colors.text, fontSize: 13 },
  recentTime: { color: colors.textMuted, fontSize: 11 },
  statusDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.accent },
  codeBox: { backgroundColor: colors.input, borderRadius: radius.md, padding: spacing.md, alignItems: 'center', gap: 6 },
  codeLabel: { color: colors.textMuted, fontSize: 12, textAlign: 'center' },
  code: { color: colors.accent, fontSize: 24, fontWeight: '700', letterSpacing: 1.2 },
  expiry: { color: colors.textMuted, fontSize: 11 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 2 },
  codeActions: { gap: 10 },
  declineButton: { minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  declineText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  disabledText: { opacity: 0.5 },
  privacy: { color: colors.textMuted, fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 24 },
  emergencyButton: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  emergencyText: { color: colors.danger, fontSize: 13, fontWeight: '700' },
});
