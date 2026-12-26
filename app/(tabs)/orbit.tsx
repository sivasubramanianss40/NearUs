import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '@/services/supabase';
import { loadPairing } from '@/services/pairing';
import { loadSharedLocations, loadSharingPreferences, publishCurrentLocation, setSharingPreferences, type LocationUpdate, type SharingPreferences } from '@/services/location';
import { colors, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';

const defaults: SharingPreferences = { location_enabled: false, emergency_location_enabled: false, emergency_audio_preference: false, emergency_video_preference: false };

export default function OrbitScreen() {
  const [userId, setUserId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('your partner');
  const [preferences, setPreferences] = useState(defaults);
  const [locations, setLocations] = useState<LocationUpdate[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      setUserId(auth.user.id);
      const pairing = await loadPairing(auth.user.id);
      if (!pairing) { setPartnerId(null); setPartnerName('your partner'); setPreferences(defaults); setLocations([]); return; }
      const partner = pairing.pairing.user_one === auth.user.id ? pairing.pairing.user_two : pairing.pairing.user_one;
      setPartnerId(partner);
      setPartnerName(pairing.partner.display_name);
      const [sharing, points] = await Promise.all([loadSharingPreferences(auth.user.id), loadSharedLocations(auth.user.id, partner)]);
      setPreferences(sharing);
      setLocations(points);
    } catch (error) {
      Alert.alert('Could not load Orbit', error instanceof Error ? error.message : 'Please try again.');
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  useEffect(() => {
    if (!preferences.location_enabled || !userId || !partnerId) return;
    const timer = setInterval(() => { void publishCurrentLocation().then(refresh).catch(() => undefined); }, 60_000);
    return () => clearInterval(timer);
  }, [preferences.location_enabled, userId, partnerId, refresh]);

  async function toggleSharing(enabled: boolean) {
    if (!userId || !partnerId) return;
    setBusy(true);
    try {
      const next = { ...preferences, location_enabled: enabled };
      if (enabled) {
        await setSharingPreferences(next);
        setPreferences(next);
        try { await publishCurrentLocation(); }
        catch (error) {
          const reverted = { ...next, location_enabled: false };
          await setSharingPreferences(reverted);
          setPreferences(reverted);
          throw error;
        }
      } else {
        await setSharingPreferences(next);
        setPreferences(next);
        setLocations((current) => current.filter((point) => point.user_id !== userId));
      }
      await refresh();
    } catch (error) {
      Alert.alert('Could not update sharing', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function updateNow() {
    setBusy(true);
    try { await publishCurrentLocation(); await refresh(); }
    catch (error) { Alert.alert('Could not update location', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  const mine = locations.find((point) => point.user_id === userId);
  const partner = locations.find((point) => point.user_id === partnerId);
  const distance = mine && partner ? distanceKm(mine.latitude, mine.longitude, partner.latitude, partner.longitude) : null;

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
    <Text style={styles.kicker}>TOGETHER MODE</Text><Text style={styles.title}>Orbit</Text>
    <Text style={styles.intro}>Share your current location only when you choose. NearUs updates while the app is open; it does not claim background tracking.</Text>
    {loading ? <ActivityIndicator style={styles.loader} color={colors.accent} /> : !partnerId ? <Card title="Pair first"><Text style={styles.body}>Orbit is available after you pair with someone.</Text></Card> : <>
      <Card title="Location sharing">
        <Text style={styles.body}>{preferences.location_enabled ? `Sharing is on with ${partnerName}. Your latest location updates while NearUs is open.` : `Sharing is off. ${partnerName} cannot see your location.`}</Text>
        <Button label={preferences.location_enabled ? 'Pause sharing' : 'Turn on sharing'} onPress={() => toggleSharing(!preferences.location_enabled)} disabled={busy} quiet={preferences.location_enabled} />
        {preferences.location_enabled ? <Button label="Update my location now" onPress={updateNow} disabled={busy} /> : null}
      </Card>
      <Card title="Last known locations">
        <LocationRow label="You" point={mine} />
        <LocationRow label={partnerName} point={partner} />
        {distance !== null ? <Text style={styles.distance}>{distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toFixed(1)} km`} apart</Text> : null}
        {partner ? <Button label={`Open ${partnerName} in Maps`} onPress={() => Linking.openURL(`https://maps.google.com/?q=${partner.latitude},${partner.longitude}`)} quiet /> : null}
      </Card>
      <Card title="Emergency location permission">
        <Text style={styles.body}>This consent lets your partner view your last saved location during an active emergency. It does not start GPS sharing or grant camera or microphone access.</Text>
        <Button label={preferences.emergency_location_enabled ? 'Revoke emergency location' : 'Allow emergency location'} disabled={busy} quiet onPress={async () => {
          setBusy(true);
          try { const next = { ...preferences, emergency_location_enabled: !preferences.emergency_location_enabled }; await setSharingPreferences(next); setPreferences(next); }
          catch (error) { Alert.alert('Could not update permission', error instanceof Error ? error.message : 'Please try again.'); }
          finally { setBusy(false); }
        }} />
        <ConsentButton label={preferences.emergency_audio_preference ? 'Revoke consent for emergency audio call' : 'Allow an emergency audio call request'} enabled={preferences.emergency_audio_preference} disabled={busy} onPress={async () => {
          setBusy(true);
          try { const next = { ...preferences, emergency_audio_preference: !preferences.emergency_audio_preference }; await setSharingPreferences(next); setPreferences(next); }
          catch (error) { Alert.alert('Could not update permission', error instanceof Error ? error.message : 'Please try again.'); }
          finally { setBusy(false); }
        }} />
        <ConsentButton label={preferences.emergency_video_preference ? 'Revoke consent for emergency video call' : 'Allow an emergency video call request'} enabled={preferences.emergency_video_preference} disabled={busy} onPress={async () => {
          setBusy(true);
          try { const next = { ...preferences, emergency_video_preference: !preferences.emergency_video_preference }; await setSharingPreferences(next); setPreferences(next); }
          catch (error) { Alert.alert('Could not update permission', error instanceof Error ? error.message : 'Please try again.'); }
          finally { setBusy(false); }
        }} />
        <Text style={styles.meta}>Consent never starts your microphone or camera. The operating system asks you before either is used.</Text>
      </Card>
    </>}
  </ScrollView>;
}

function LocationRow({ label, point }: { label: string; point?: LocationUpdate }) {
  return <View style={styles.locationRow}><Text style={styles.body}>{label}</Text><Text style={styles.meta}>{point ? `${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)} · ${age(point.updated_at)}` : 'No location shared'}</Text></View>;
}
function Card({ title, children }: { title: string; children: React.ReactNode }) { return <View style={styles.card}><Text style={styles.cardTitle}>{title}</Text>{children}</View>; }
function Button({ label, onPress, disabled = false, quiet = false }: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, quiet && styles.quiet, disabled && styles.disabled]}><Text style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text></Pressable>;
}
function ConsentButton({ label, enabled, disabled, onPress }: { label: string; enabled: boolean; disabled: boolean; onPress: () => void }) { return <Pressable accessibilityRole="switch" accessibilityState={{ checked: enabled, disabled }} disabled={disabled} onPress={onPress} style={[styles.button, styles.quiet, disabled && styles.disabled]}><Text style={styles.quietText}>{label}</Text><Text style={styles.meta}>{enabled ? 'Allowed' : 'Off'}</Text></Pressable>; }
function age(value: string) { const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000)); return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} hr ago`; }
function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number) { const r = 6371; const dLat = (bLat - aLat) * Math.PI / 180; const dLon = (bLon - aLon) * Math.PI / 180; const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLon / 2) ** 2; return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); }
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background }, content: { padding: 24, paddingBottom: 40, gap: 14 }, kicker: { color: colors.accent, fontSize: 11, fontWeight: '700', letterSpacing: 1.5, marginTop: 12 }, title: { color: colors.text, fontSize: 30, fontWeight: '700' }, intro: { color: colors.textMuted, fontSize: 14, lineHeight: 22, marginBottom: 8 }, loader: { marginTop: 100 }, card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: 12 }, cardTitle: { color: colors.text, fontSize: 17, fontWeight: '700' }, body: { color: colors.textMuted, fontSize: 14, lineHeight: 21 }, meta: { color: colors.textMuted, fontSize: 12, marginTop: 5 }, locationRow: { borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 8 }, distance: { color: colors.accent, fontWeight: '700', fontSize: 17, textAlign: 'center', padding: 6 }, button: { minHeight: 48, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, quiet: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border }, disabled: { opacity: 0.5 }, buttonText: { color: colors.background, fontSize: 14, fontWeight: '700' }, quietText: { color: colors.text } });
