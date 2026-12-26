import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '@/services/supabase';
import { loadPairing } from '@/services/pairing';
import { deleteMemory, getMemoryUrl, loadMemories, saveMemory, type Memory } from '@/services/memories';
import { colors, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';

export default function MemoriesScreen() {
  const [userId, setUserId] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [items, setItems] = useState<Memory[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [caption, setCaption] = useState('');
  const [date, setDate] = useState('');
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      setUserId(auth.user.id);
      const pairing = await loadPairing(auth.user.id);
      if (!pairing) { setCoupleId(null); setItems([]); return; }
      const id = pairing.pairing.id;
      setCoupleId(id);
      const rows = await loadMemories(id);
      setItems(rows);
      const signed = await Promise.all(rows.filter((item) => item.media_path).map(async (item) => [item.id, await getMemoryUrl(item.media_path!)] as const));
      setUrls(Object.fromEntries(signed));
    } catch (error) {
      Alert.alert('Could not load memories', error instanceof Error ? error.message : 'Please try again.');
    } finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  async function choosePhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return Alert.alert('Photo permission needed', 'Allow photo access in device settings to add a picture to a memory.');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 0.82 });
    if (!result.canceled) setPhoto(result.assets[0] ?? null);
  }

  async function create() {
    if (!coupleId || !userId) return;
    const cleanCaption = caption.trim();
    if (!cleanCaption && !photo) return Alert.alert('Add something to remember', 'Write a note or choose a photo.');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Alert.alert('Check the date', 'Use YYYY-MM-DD, or leave it blank.');
    setBusy(true);
    try {
      await saveMemory(userId, coupleId, cleanCaption, date || null, photo ? { uri: photo.uri, fileName: photo.fileName, mimeType: photo.mimeType } : undefined);
      setCaption(''); setDate(''); setPhoto(null);
      await refresh();
    } catch (error) { Alert.alert('Could not save memory', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  function confirmDelete(item: Memory) {
    Alert.alert('Delete this memory?', 'This removes it from the shared timeline for both of you.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try { await deleteMemory(item); setItems((current) => current.filter((row) => row.id !== item.id)); }
        catch (error) { Alert.alert('Could not delete memory', error instanceof Error ? error.message : 'Please try again.'); }
      } },
    ]);
  }

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.kicker}>YOUR SHARED SPACE</Text><Text style={styles.title}>Memories</Text>
    {loading ? <ActivityIndicator style={styles.loader} color={colors.accent} /> : !coupleId ? <Card><Text style={styles.body}>Pair with someone to start a private shared timeline.</Text></Card> : <>
      <Card>
        <Text style={styles.cardTitle}>Save a moment</Text>
        <TextInput value={caption} onChangeText={setCaption} multiline maxLength={2000} placeholder="A note or a little context…" placeholderTextColor={colors.textMuted} accessibilityLabel="Memory caption" style={[styles.input, styles.multiline]} />
        <TextInput value={date} onChangeText={setDate} placeholder="Memory date · YYYY-MM-DD (optional)" placeholderTextColor={colors.textMuted} accessibilityLabel="Memory date" autoCapitalize="none" style={styles.input} />
        <Button label={photo ? 'Change photo' : 'Choose a photo'} onPress={choosePhoto} quiet />
        {photo ? <Image source={{ uri: photo.uri }} style={styles.preview} resizeMode="cover" /> : null}
        <Button label="Save memory" onPress={create} disabled={busy} />
      </Card>
      {items.length ? items.map((item) => <Card key={item.id}>
        {item.media_path && urls[item.id] ? <Image source={{ uri: urls[item.id] }} style={styles.memoryImage} resizeMode="cover" /> : null}
        {item.caption ? <Text style={styles.memoryCaption}>{item.caption}</Text> : null}
        <Text style={styles.meta}>{item.memory_date ? `${item.memory_date} · ` : ''}{new Date(item.created_at).toLocaleDateString()}</Text>
        {item.uploaded_by === userId ? <Pressable accessibilityRole="button" onPress={() => confirmDelete(item)}><Text style={styles.delete}>Delete memory</Text></Pressable> : null}
      </Card>) : <Card><Text style={styles.body}>Your shared timeline is ready. Save a photo or a note to begin.</Text></Card>}
    </>}
  </ScrollView>;
}

function Card({ children }: { children: React.ReactNode }) { return <View style={styles.card}>{children}</View>; }
function Button({ label, onPress, disabled = false, quiet = false }: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) { return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, quiet && styles.quiet, disabled && styles.disabled]}><Text style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background }, content: { padding: 24, paddingBottom: 42, gap: 14 }, kicker: { color: colors.accent, fontSize: 11, fontWeight: '700', letterSpacing: 1.5, marginTop: 12 }, title: { color: colors.text, fontSize: 30, fontWeight: '700', marginBottom: 8 }, loader: { marginTop: 100 }, card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: 12 }, cardTitle: { color: colors.text, fontSize: 17, fontWeight: '700' }, body: { color: colors.textMuted, fontSize: 14, lineHeight: 22 }, input: { minHeight: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.input, paddingHorizontal: 14, color: colors.text, fontSize: 15 }, multiline: { minHeight: 90, paddingTop: 12, textAlignVertical: 'top' }, button: { minHeight: 48, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, quiet: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border }, disabled: { opacity: 0.5 }, buttonText: { color: colors.background, fontSize: 14, fontWeight: '700' }, quietText: { color: colors.text }, preview: { width: '100%', height: 180, borderRadius: radius.md }, memoryImage: { width: '100%', height: 250, borderRadius: radius.md }, memoryCaption: { color: colors.text, fontSize: 15, lineHeight: 22 }, meta: { color: colors.textMuted, fontSize: 12 }, delete: { alignSelf: 'flex-end', color: colors.danger, fontWeight: '600', padding: 8 } });
