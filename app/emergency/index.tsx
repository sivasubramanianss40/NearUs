import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '@/services/supabase';
import { loadActiveEmergencies, startEmergency, acknowledgeEmergency, endEmergency, type EmergencySession } from '@/services/emergency';
import { dispatchEmergencyNotification } from '@/services/notifications';
import { loadPairing } from '@/services/pairing';
import { loadSharedLocations, loadSharingPreferences, publishCurrentLocation, type LocationUpdate } from '@/services/location';
import { colors, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';

type Contact = { id: string; contact_name: string; contact_phone: string };

export default function EmergencyScreen() {
  const [userId, setUserId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('your partner');
  const [sessions, setSessions] = useState<EmergencySession[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [locations, setLocations] = useState<LocationUpdate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      setUserId(auth.user.id);
      const pairing = await loadPairing(auth.user.id);
      const otherId = pairing ? pairing.pairing.user_one === auth.user.id ? pairing.pairing.user_two : pairing.pairing.user_one : null;
      setPartnerId(otherId);
      setPartnerName(pairing?.partner.display_name ?? 'your partner');
      const [rows, contactResult] = await Promise.all([
        loadActiveEmergencies(),
        supabase.from('emergency_contacts').select('id,contact_name,contact_phone').eq('user_id', auth.user.id).order('priority'),
      ]);
      if (contactResult.error) throw contactResult.error;
      setContacts((contactResult.data ?? []) as Contact[]);
      setSessions(rows.filter((row) => row.activated_by === auth.user.id || row.activated_by === otherId));
      setLocations(otherId ? await loadSharedLocations(auth.user.id, otherId) : []);
    } catch (error) { Alert.alert('Could not load emergency status', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 8_000);
    return () => clearInterval(timer);
  }, [refresh]));

  async function activate(level: 'sos' | 'check_in') {
    setBusy(true);
    try {
      const { sessionId, eventId } = await startEmergency(level);
      await refresh();
      if (eventId) {
        try {
          const delivery = await dispatchEmergencyNotification(eventId);
          if (delivery.sent === 0) {
            const reason = delivery.suppressed === 'disabled'
              ? 'Your partner disabled emergency notifications.'
              : delivery.suppressed === 'no_registered_devices'
                ? 'Your partner has no registered push device.'
                : 'The partner push could not be confirmed.';
            Alert.alert('Emergency session is active', `${reason} Call them or local emergency services if needed.`);
          }
        }
        catch (error) { Alert.alert('Emergency session is active', `NearUs could not confirm the partner push. Call them or local emergency services if needed. ${error instanceof Error ? error.message : ''}`); }
      }
      const { data: auth } = await supabase!.auth.getUser();
      if (auth.user) {
        try {
          const consent = await loadSharingPreferences(auth.user.id);
          if (consent.emergency_location_enabled) await publishCurrentLocation();
        } catch (error) {
          Alert.alert('Session is active; location was not updated', error instanceof Error ? error.message : 'Check location permission and network.');
        }
      }
      if (!partnerId) Alert.alert('No partner is paired', 'Your emergency session is recorded on this account. Call your trusted contact or local emergency services directly.');
      void sessionId;
    } catch (error) { Alert.alert('Could not activate', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  function confirmStart(level: 'sos' | 'check_in') {
    const title = level === 'sos' ? 'Activate SOS?' : 'Send a check-in?';
    const message = level === 'sos' ? 'This creates an emergency session and attempts to alert your partner. NearUs cannot contact emergency services for you.' : 'This creates a check-in session and attempts to alert your partner.';
    Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: level === 'sos' ? 'Activate SOS' : 'Send check-in', style: level === 'sos' ? 'destructive' : 'default', onPress: () => void activate(level) }]);
  }

  async function acknowledge(session: EmergencySession) {
    setBusy(true);
    try { await acknowledgeEmergency(session.id); await refresh(); }
    catch (error) { Alert.alert('Could not acknowledge', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function textContact(contact: Contact) {
    const activeOwnSession = sessions.some((session) => session.activated_by === userId);
    const body = encodeURIComponent(activeOwnSession ? 'I need help. I started an emergency session in NearUs. Please contact me now.' : 'Can you check in with me? Please contact me when you can.');
    const separator = Platform.OS === 'ios' ? '&' : '?';
    try { await Linking.openURL(`sms:${contact.contact_phone}${separator}body=${body}`); }
    catch (error) { Alert.alert('Could not open messages', error instanceof Error ? error.message : 'Use your phone’s messaging app to contact them.'); }
  }

  function finish(session: EmergencySession, outcome: 'cancelled' | 'resolved' | 'safe_arrival') {
    const label = outcome === 'cancelled' ? 'Cancel session' : outcome === 'safe_arrival' ? 'Mark safe arrival' : 'Resolve session';
    Alert.alert(label + '?', 'This will close the active emergency session.', [{ text: 'Keep active', style: 'cancel' }, { text: label, onPress: async () => {
      setBusy(true);
      try { await endEmergency(session.id, outcome); await refresh(); }
      catch (error) { Alert.alert('Could not close session', error instanceof Error ? error.message : 'Please try again.'); }
      finally { setBusy(false); }
    } }]);
  }

  const own = sessions.find((session) => session.activated_by === userId);
  const incoming = sessions.find((session) => session.activated_by === partnerId);

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <Text style={styles.kicker}>SAFETY</Text><Text style={styles.title}>Emergency</Text>
    <View style={styles.notice}><Text style={styles.noticeText}>NearUs is not an emergency service. If someone is in immediate danger, call your local emergency number now.</Text><Pressable accessibilityRole="button" onPress={() => void Linking.openURL('tel:112')}><Text style={styles.call}>Call 112</Text></Pressable></View>
    {loading ? <ActivityIndicator style={styles.loader} color={colors.accent} /> : <>
      {incoming ? <Card title={`${partnerName} needs you`} emergency>
        <Text style={styles.body}>{incoming.activation_level === 'sos' ? 'SOS is active.' : 'A check-in is active.'} Started {new Date(incoming.started_at).toLocaleString()}.</Text>
        {locations.find((point) => point.user_id === partnerId) ? <EmergencyLocation point={locations.find((point) => point.user_id === partnerId)!} /> : null}
        <Text style={styles.body}>{incoming.acknowledged_at ? `You acknowledged at ${new Date(incoming.acknowledged_at).toLocaleTimeString()}.` : 'They have not received your acknowledgement yet.'}</Text>
        {!incoming.acknowledged_at ? <Button label="I see this · acknowledge" onPress={() => void acknowledge(incoming)} disabled={busy} /> : null}
        <Text style={styles.meta}>Call {partnerName} directly if you can. NearUs does not activate their microphone or camera.</Text>
      </Card> : null}
      {own ? <Card title={own.activation_level === 'sos' ? 'Your SOS is active' : 'Your check-in is active'} emergency>
        <Text style={styles.body}>Started {new Date(own.started_at).toLocaleString()}.</Text>
        {locations.find((point) => point.user_id === userId) ? <EmergencyLocation point={locations.find((point) => point.user_id === userId)!} /> : null}
        <Text style={styles.body}>{own.acknowledged_at ? `${partnerName} acknowledged at ${new Date(own.acknowledged_at).toLocaleTimeString()}.` : 'Waiting for your partner to acknowledge.'}</Text>
        <Button label="Cancel session" onPress={() => finish(own, 'cancelled')} disabled={busy} quiet />
        <Button label="Mark safe arrival" onPress={() => finish(own, 'safe_arrival')} disabled={busy} />
        <Button label="Resolve session" onPress={() => finish(own, 'resolved')} disabled={busy} quiet />
      </Card> : <>
        <Pressable accessibilityRole="button" accessibilityLabel="Activate SOS" disabled={busy} onLongPress={() => confirmStart('sos')} delayLongPress={700} style={[styles.sos, busy && styles.disabled]}><Text style={styles.sosTitle}>Hold for SOS</Text><Text style={styles.sosBody}>Press and hold for 0.7 seconds</Text></Pressable>
        <Button label="Send a check-in" onPress={() => confirmStart('check_in')} disabled={busy} quiet />
      </>}
      <Card title="What NearUs can do">
        <Text style={styles.body}>NearUs records the session and attempts to send a push to your paired partner. If you have allowed emergency location, the app attempts a foreground location update. Push delivery, GPS, mobile networks, and background operation can fail.</Text>
        <Text style={styles.meta}>Emergency contacts are saved in Settings, but automated SMS/call delivery is not connected yet.</Text>
        {contacts.length ? <View style={styles.contactList}><Text style={styles.body}>Text a trusted contact</Text>{contacts.map((contact) => <Pressable key={contact.id} accessibilityRole="button" onPress={() => void textContact(contact)} style={styles.contactButton}><Text style={styles.contactText}>{contact.contact_name}</Text></Pressable>)}</View> : <Text style={styles.meta}>Add trusted contacts in Settings so you can open a message to them here.</Text>}
      </Card>
    </>}
  </ScrollView>;
}

function Card({ title, emergency = false, children }: { title: string; emergency?: boolean; children: React.ReactNode }) { return <View style={[styles.card, emergency && styles.emergencyCard]}><Text style={[styles.cardTitle, emergency && styles.emergencyText]}>{title}</Text>{children}</View>; }
function EmergencyLocation({ point }: { point: LocationUpdate }) { return <View style={styles.locationBox}><Text style={styles.body}>Last location · {new Date(point.updated_at).toLocaleString()}</Text><Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`https://maps.google.com/?q=${point.latitude},${point.longitude}`)}><Text style={styles.call}>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)} · Open map</Text></Pressable></View>; }
function Button({ label, onPress, disabled, quiet = false }: { label: string; onPress: () => void; disabled: boolean; quiet?: boolean }) { return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, quiet && styles.quiet, disabled && styles.disabled]}><Text style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background }, content: { padding: 24, paddingBottom: 44, gap: 14 }, kicker: { color: colors.danger, fontSize: 11, fontWeight: '700', letterSpacing: 1.5, marginTop: 12 }, title: { color: colors.text, fontSize: 30, fontWeight: '700' }, notice: { backgroundColor: '#2C1B1B', borderRadius: radius.md, borderWidth: 1, borderColor: colors.danger, padding: 14, gap: 10 }, noticeText: { color: colors.text, fontSize: 13, lineHeight: 20 }, call: { color: '#FF8B8B', fontSize: 15, fontWeight: '700' }, loader: { marginTop: 90 }, card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: 12 }, emergencyCard: { borderColor: colors.danger }, cardTitle: { color: colors.text, fontSize: 17, fontWeight: '700' }, emergencyText: { color: '#FF8B8B' }, body: { color: colors.textMuted, fontSize: 14, lineHeight: 21 }, meta: { color: colors.textMuted, fontSize: 12, lineHeight: 18 }, locationBox: { backgroundColor: colors.surfaceRaised, borderRadius: radius.md, padding: 12, gap: 5 }, contactList: { gap: 8, paddingTop: 6 }, contactButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border }, contactText: { color: colors.accent, fontWeight: '700' }, sos: { minHeight: 120, borderRadius: radius.lg, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 18 }, sosTitle: { color: colors.text, fontSize: 24, fontWeight: '800' }, sosBody: { color: colors.text, fontSize: 13 }, button: { minHeight: 48, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, quiet: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border }, buttonText: { color: colors.background, fontSize: 14, fontWeight: '700' }, quietText: { color: colors.text }, disabled: { opacity: 0.5 } });
