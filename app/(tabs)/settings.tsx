import { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { router } from 'expo-router';
import { supabase } from '@/services/supabase';
import { colors, radius, spacing } from '@/theme/tokens';
import { getWidgetDetailsEnabled, setWidgetDetailsEnabled } from '@/services/widget';
import { Alert } from '@/services/alert';

type Preferences = { heartbeat_enabled: boolean; emergency_enabled: boolean; quiet_hours_enabled: boolean; quiet_hours_start: string | null; quiet_hours_end: string | null; timezone: string };
type Contact = { id: string; contact_name: string; contact_phone: string; priority: number };
type Device = { id: string; device_label: string; last_seen_at: string; revoked_at: string | null };
const defaults: Preferences = { heartbeat_enabled: true, emergency_enabled: true, quiet_hours_enabled: false, quiet_hours_start: '22:00', quiet_hours_end: '07:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };

export default function SettingsScreen() {
  const [userId, setUserId] = useState<string | null>(null);
  const [preferences, setPreferences] = useState(defaults);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [widgetDetails, setWidgetDetails] = useState(false);
  const [widgetBusy, setWidgetBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      setUserId(auth.user.id);
      const [prefResult, contactResult, deviceResult] = await Promise.all([
        supabase.from('notification_preferences').select('heartbeat_enabled,emergency_enabled,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone').eq('user_id', auth.user.id).maybeSingle(),
        supabase.from('emergency_contacts').select('id,contact_name,contact_phone,priority').eq('user_id', auth.user.id).order('priority'),
        supabase.from('device_sessions').select('id,device_label,last_seen_at,revoked_at').eq('user_id', auth.user.id).order('last_seen_at', { ascending: false }),
      ]);
      if (prefResult.error) throw prefResult.error;
      if (contactResult.error) throw contactResult.error;
      if (deviceResult.error) throw deviceResult.error;
      setPreferences(prefResult.data ? {
        ...defaults,
        ...prefResult.data,
        quiet_hours_start: prefResult.data.quiet_hours_start?.slice(0, 5) ?? null,
        quiet_hours_end: prefResult.data.quiet_hours_end?.slice(0, 5) ?? null,
      } as Preferences : defaults);
      setContacts((contactResult.data ?? []) as Contact[]);
      setDevices((deviceResult.data ?? []) as Device[]);
    } catch (error) { Alert.alert('Could not load settings', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  useFocusEffect(useCallback(() => { let active = true; void getWidgetDetailsEnabled().then((value) => { if (active) setWidgetDetails(value); }).catch(() => undefined); return () => { active = false; }; }, []));

  async function changeWidgetDetails(enabled: boolean) {
    const previous = widgetDetails;
    setWidgetDetails(enabled); setWidgetBusy(true);
    try { await setWidgetDetailsEnabled(enabled); }
    catch (error) { setWidgetDetails(previous); Alert.alert('Could not update widget', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setWidgetBusy(false); }
  }

  async function savePreferences(next: Preferences) {
    setPreferences(next);
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('upsert_notification_preferences', {
        heartbeat_on: next.heartbeat_enabled,
        emergency_on: next.emergency_enabled,
        quiet_enabled: next.quiet_hours_enabled,
        quiet_start: next.quiet_hours_enabled ? next.quiet_hours_start : null,
        quiet_end: next.quiet_hours_enabled ? next.quiet_hours_end : null,
        timezone_name: next.timezone,
      });
      if (error) throw error;
    } catch (error) { setPreferences(preferences); Alert.alert('Could not save preference', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function addContact() {
    const name = contactName.trim(); const phone = contactPhone.trim();
    if (!name || name.length > 80 || phone.length < 3 || phone.length > 40) return Alert.alert('Check contact details', 'Enter a name and a phone number between 3 and 40 characters.');
    if (!supabase || !userId) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('emergency_contacts').insert({ user_id: userId, contact_name: name, contact_phone: phone, priority: contacts.length + 1 });
      if (error) throw error;
      setContactName(''); setContactPhone(''); await refresh();
    } catch (error) { Alert.alert('Could not save contact', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function removeContact(contact: Contact) {
    if (!supabase) return;
    const { error } = await supabase.from('emergency_contacts').delete().eq('id', contact.id);
    if (error) Alert.alert('Could not remove contact', error.message);
    else setContacts((current) => current.filter((row) => row.id !== contact.id));
  }

  async function revokeDevice(device: Device) {
    if (!supabase) return;
    const { error } = await supabase.rpc('revoke_device', { device_session_id: device.id });
    if (error) Alert.alert('Could not revoke device', error.message);
    else setDevices((current) => current.map((row) => row.id === device.id ? { ...row, revoked_at: new Date().toISOString() } : row));
  }

  function confirmDeleteAccount() {
    Alert.alert('Delete your NearUs account?', 'This permanently deletes your account and private memories. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: async () => {
        if (!supabase) return;
        setBusy(true);
        try {
          const { data, error } = await supabase.functions.invoke('delete-account', { body: {} });
          if (error) throw error;
          await supabase.auth.signOut({ scope: 'local' });
          if (data?.cleanup_pending) Alert.alert('Account deleted', 'Your account is gone. Some private storage cleanup could not be confirmed and needs administrator follow-up.', [{ text: 'Continue', onPress: () => router.replace('/(auth)/sign-in') }]);
          else router.replace('/(auth)/sign-in');
        } catch (error) { setBusy(false); Alert.alert('Could not delete account', error instanceof Error ? error.message : 'Please try again.'); }
      } },
    ]);
  }

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.kicker}>YOUR CONTROLS</Text><Text style={styles.title}>Settings</Text>
    {loading ? <ActivityIndicator style={styles.loader} color={colors.accent} /> : <>
      <Card title="Notifications">
        <SettingRow title="Heartbeat messages" detail="Allow push alerts for affection messages." value={preferences.heartbeat_enabled} disabled={busy} onValueChange={(value) => void savePreferences({ ...preferences, heartbeat_enabled: value })} />
        <SettingRow title="Emergency alerts" detail="Allow push alerts for your partner’s emergency sessions." value={preferences.emergency_enabled} disabled={busy} onValueChange={(value) => void savePreferences({ ...preferences, emergency_enabled: value })} />
        <SettingRow title="Quiet hours" detail="Suppress heartbeat push notifications during this time." value={preferences.quiet_hours_enabled} disabled={busy} onValueChange={(value) => void savePreferences({ ...preferences, quiet_hours_enabled: value })} />
        {preferences.quiet_hours_enabled ? <View style={styles.timeRow}>
          <TextInput value={preferences.quiet_hours_start ?? ''} onChangeText={(value) => setPreferences((p) => ({ ...p, quiet_hours_start: value }))} onEndEditing={() => commitQuietHours(preferences, savePreferences)} placeholder="22:00" accessibilityLabel="Quiet hours start" keyboardType="numbers-and-punctuation" style={styles.timeInput} />
          <Text style={styles.body}>to</Text>
          <TextInput value={preferences.quiet_hours_end ?? ''} onChangeText={(value) => setPreferences((p) => ({ ...p, quiet_hours_end: value }))} onEndEditing={() => commitQuietHours(preferences, savePreferences)} placeholder="07:00" accessibilityLabel="Quiet hours end" keyboardType="numbers-and-punctuation" style={styles.timeInput} />
        </View> : null}
        <Text style={styles.meta}>Timezone: {preferences.timezone}. Emergency alerts are not suppressed by quiet hours.</Text>
      </Card>
      <Card title="Trusted contacts">
        <Text style={styles.body}>Contacts are stored privately. The current app does not send SMS or call them automatically.</Text>
        {contacts.map((contact) => <View key={contact.id} style={styles.row}><View style={styles.flex}><Text style={styles.rowTitle}>{contact.contact_name}</Text><Text style={styles.meta}>{contact.contact_phone}</Text></View><Pressable accessibilityRole="button" onPress={() => Alert.alert('Remove contact?', contact.contact_name, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void removeContact(contact) }])}><Text style={styles.remove}>Remove</Text></Pressable></View>)}
        <TextInput value={contactName} onChangeText={setContactName} placeholder="Contact name" placeholderTextColor={colors.textMuted} accessibilityLabel="Contact name" style={styles.input} />
        <TextInput value={contactPhone} onChangeText={setContactPhone} placeholder="Phone number" placeholderTextColor={colors.textMuted} accessibilityLabel="Contact phone number" keyboardType="phone-pad" style={styles.input} />
        <Button label="Add trusted contact" onPress={addContact} disabled={busy} />
      </Card>
      <Card title="Devices">
        {devices.length ? devices.map((device) => <View key={device.id} style={styles.row}><View style={styles.flex}><Text style={styles.rowTitle}>{device.device_label}</Text><Text style={styles.meta}>{device.revoked_at ? 'Revoked' : `Last active ${new Date(device.last_seen_at).toLocaleString()}`}</Text></View>{!device.revoked_at ? <Pressable accessibilityRole="button" onPress={() => Alert.alert('Revoke device?', `${device.device_label} will stop receiving NearUs push notifications.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Revoke', style: 'destructive', onPress: () => void revokeDevice(device) }])}><Text style={styles.remove}>Revoke</Text></Pressable> : null}</View>) : <Text style={styles.body}>No devices are registered yet. Pair and allow notifications to add this device.</Text>}
      </Card>
      <Card title="Privacy">
        {Platform.OS === 'android' ? <>
          <SettingRow title="Show partner details on widget" detail="Off by default. When enabled, the Android home screen widget can show your partner’s name and latest note." value={widgetDetails} disabled={widgetBusy} onValueChange={(value) => void changeWidgetDetails(value)} />
          <Text style={styles.meta}>The NearUs home screen widget is available in an Android development or production build. It cannot run in Expo Go.</Text>
        </> : <Text style={styles.meta}>The home screen widget is currently available on Android.</Text>}
        <Text style={styles.body}>Your location, emergency consent, and notification preferences are managed in Orbit and this screen. Unpairing removes shared access immediately.</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={confirmDeleteAccount}><Text style={styles.deleteAccount}>Delete NearUs account</Text></Pressable>
      </Card>
    </>}
  </ScrollView>;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) { return <View style={styles.card}><Text style={styles.cardTitle}>{title}</Text>{children}</View>; }
function commitQuietHours(value: Preferences, save: (next: Preferences) => Promise<void>) {
  const valid = (time: string | null) => !!time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (!valid(value.quiet_hours_start) || !valid(value.quiet_hours_end)) {
    Alert.alert('Check quiet hours', 'Enter both times in 24-hour HH:MM format, such as 22:00 and 07:00.');
    return;
  }
  void save(value);
}
function SettingRow({ title, detail, value, disabled, onValueChange }: { title: string; detail: string; value: boolean; disabled: boolean; onValueChange: (value: boolean) => void }) { return <View style={styles.setting}><View style={styles.flex}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.meta}>{detail}</Text></View><Switch value={value} disabled={disabled} onValueChange={onValueChange} trackColor={{ false: colors.border, true: colors.accentDeep }} thumbColor={value ? colors.accent : colors.textMuted} accessibilityLabel={title} /></View>; }
function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled: boolean }) { return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background }, content: { padding: 24, paddingBottom: 42, gap: 14 }, kicker: { color: colors.accent, fontSize: 11, fontWeight: '700', letterSpacing: 1.5, marginTop: 12 }, title: { color: colors.text, fontSize: 30, fontWeight: '700', marginBottom: 8 }, loader: { marginTop: 100 }, card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: 14 }, cardTitle: { color: colors.text, fontSize: 17, fontWeight: '700' }, body: { color: colors.textMuted, fontSize: 14, lineHeight: 21 }, setting: { flexDirection: 'row', alignItems: 'center', gap: 8 }, flex: { flex: 1 }, row: { minHeight: 50, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }, rowTitle: { color: colors.text, fontSize: 14, fontWeight: '600' }, meta: { color: colors.textMuted, fontSize: 12, lineHeight: 17, marginTop: 3 }, remove: { color: colors.danger, fontWeight: '600', padding: 8 }, deleteAccount: { color: colors.danger, fontSize: 14, fontWeight: '700', paddingVertical: 8 }, timeRow: { flexDirection: 'row', gap: 10, alignItems: 'center' }, timeInput: { flex: 1, minHeight: 44, backgroundColor: colors.input, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 12, color: colors.text, textAlign: 'center' }, input: { minHeight: 48, backgroundColor: colors.input, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 12, color: colors.text }, button: { minHeight: 48, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md }, buttonText: { color: colors.background, fontSize: 14, fontWeight: '700' }, disabled: { opacity: 0.5 } });
