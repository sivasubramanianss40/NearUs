import { useCallback, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '@/services/supabase';
import { loadPairing } from '@/services/pairing';
import {
  deleteMemory,
  getMemoryUrl,
  loadMemories,
  saveMemory,
  updateMemory,
  type Memory,
} from '@/services/memories';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { daysUntilNextAnniversary, isValidCalendarDate } from '@/utils/format';
import {
  FocusInput,
  MemoriesSkeleton,
  ModernRefreshScroll,
  ScalePressable,
} from '@/components/ui/UiBundle';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';

const MEMORIES_CACHE_KEY = (uid: string) => `nearus.cache.memories.${uid}`;
const HIDDEN_DATES_KEY = (cid: string) => `nearus.memories.hidden-dates.${cid}`;

type MemoriesSnapshot = {
  coupleId: string | null;
  pairedSince: string | null;
  partnerName: string;
  items: Memory[];
  urls: Record<string, string>;
};
import { colors, fontFamily, radius } from '@/theme/tokens';
import { Alert } from '@/services/alert';

function formatFriendlyMemoryDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function MemoriesScreen() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [pairedSince, setPairedSince] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('Partner');
  const [items, setItems] = useState<Memory[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [caption, setCaption] = useState('');
  const [date, setDate] = useState('');
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [editing, setEditing] = useState<Memory | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventBusy, setEventBusy] = useState(false);
  const [hiddenDates, setHiddenDates] = useState<string[]>([]);
  const [viewerItem, setViewerItem] = useState<Memory | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const firstPartner = partnerName.trim().split(' ')[0] || 'Partner';

  // Instant Frame-1 cache hydration so Memories renders immediately without skeleton flash
  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      const cached = await readCachedAccount();
      if (!active || !cached) return;
      setUserId(cached.userId);
      setCoupleId(cached.pairing?.id ?? null);
      if (cached.pairing?.created_at) setPairedSince(cached.pairing.created_at);
      if (cached.partnerName) setPartnerName(cached.partnerName);
      try {
        const raw = await AsyncStorage.getItem(MEMORIES_CACHE_KEY(cached.userId));
        if (raw && active) {
          const snap = JSON.parse(raw) as Partial<MemoriesSnapshot>;
          const cid = snap.coupleId ?? cached.pairing?.id ?? null;
          let nextHidden: string[] = [];
          if (cid) {
            const hiddenRaw = await AsyncStorage.getItem(HIDDEN_DATES_KEY(cid)).catch(() => null);
            if (hiddenRaw) {
              try {
                const parsed = JSON.parse(hiddenRaw);
                if (Array.isArray(parsed)) nextHidden = parsed.filter((v): v is string => typeof v === 'string');
              } catch {
                // ignore malformed cache
              }
            }
          }
          if (!active) return;
          // Apply hiddenDates BEFORE/WITH cached items so hidden/deleted dates never flash back.
          setHiddenDates(nextHidden);
          if (snap.coupleId !== undefined) setCoupleId(snap.coupleId);
          if (snap.pairedSince !== undefined) setPairedSince(snap.pairedSince);
          if (snap.partnerName) setPartnerName(snap.partnerName);
          if (Array.isArray(snap.items)) setItems(snap.items);
          if (snap.urls && typeof snap.urls === 'object') setUrls(snap.urls);
          setLoading(false);
        }
      } catch {
        // Ignore cache read error.
      }
    })();
    return () => { active = false; };
  }, []));

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); setRefreshing(false); return; }
    try {
      const user = await resolveConnectedUser();
      if (!user) return;
      setUserId(user.id);
      const pairing = await loadPairing(user.id);
      if (!pairing) {
        setCoupleId(null);
        setPairedSince(null);
        setItems([]);
        setUrls({});
        return;
      }
      const id = pairing.pairing.id;
      setCoupleId(id);
      setPairedSince(pairing.pairing.created_at);
      setPartnerName(pairing.partner.display_name);
      const [rows, hiddenRaw] = await Promise.all([
        loadMemories(id),
        AsyncStorage.getItem(HIDDEN_DATES_KEY(id)).catch(() => null),
      ]);
      setItems(rows);
      if (hiddenRaw) {
        try {
          const parsed = JSON.parse(hiddenRaw);
          if (Array.isArray(parsed)) setHiddenDates(parsed.filter((v): v is string => typeof v === 'string'));
        } catch {
          // ignore malformed cache
        }
      } else {
        setHiddenDates([]);
      }

      const withMedia = rows.filter((item) => item.media_path);
      const settled = await Promise.allSettled(
        withMedia.map(async (item) => [item.id, await getMemoryUrl(item.media_path!)] as const),
      );
      const nextUrls: Record<string, string> = {};
      for (const result of settled) {
        if (result.status === 'fulfilled') nextUrls[result.value[0]] = result.value[1];
      }
      setUrls(nextUrls);
      const snapshot: MemoriesSnapshot = {
        coupleId: id,
        pairedSince: pairing.pairing.created_at,
        partnerName: pairing.partner.display_name,
        items: rows,
        urls: nextUrls,
      };
      void AsyncStorage.setItem(MEMORIES_CACHE_KEY(user.id), JSON.stringify(snapshot)).catch(() => undefined);
    } catch (error) {
      Alert.alert('Could not load memories', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const resetComposer = () => {
    setEditing(null);
    setCaption('');
    setDate('');
    setPhoto(null);
    setComposerOpen(false);
  };

  const openNewComposer = () => {
    tapHaptic();
    setEditing(null);
    setCaption('');
    setDate('');
    setPhoto(null);
    setComposerOpen(true);
  };

  const startEdit = (item: Memory) => {
    tapHaptic();
    setEditing(item);
    setCaption(item.caption);
    setDate(item.memory_date ?? '');
    setPhoto(null);
    setComposerOpen(true);
  };

  async function choosePhoto() {
    tapHaptic();
    if (Platform.OS === 'ios') {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        return Alert.alert('Photo permission needed', 'Allow photo access in device settings to add a picture.');
      }
    }
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.78,
        base64: true,
      });
      if (!result.canceled) setPhoto(result.assets[0] ?? null);
    } catch (pickerError) {
      Alert.alert('Could not open photo picker', pickerError instanceof Error ? pickerError.message : 'Please try again.');
    }
  }

  async function submit() {
    if (!coupleId || !userId || busy) return;
    const cleanCaption = caption.trim();
    const cleanDate = date.trim();
    if (cleanDate && !isValidCalendarDate(cleanDate)) {
      return Alert.alert('Check the date', 'Use YYYY-MM-DD format, or leave it blank.');
    }
    setBusy(true);
    try {
      if (editing) {
        await updateMemory(editing, cleanCaption, cleanDate || null);
      } else {
        if (!cleanCaption && !photo) {
          setBusy(false);
          return Alert.alert('Add something to remember', 'Write a note or choose a photo.');
        }
        await saveMemory(
          userId,
          coupleId,
          cleanCaption,
          cleanDate || null,
          photo
            ? {
                uri: photo.uri,
                base64: photo.base64,
                fileName: photo.fileName,
                mimeType: photo.mimeType,
                fileSize: photo.fileSize,
              }
            : undefined,
        );
      }
      resetComposer();
      successHaptic();
      await refresh();
    } catch (error) {
      Alert.alert(editing ? 'Could not update memory' : 'Could not save memory', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function hideUpcomingDate(key: string, label: string) {
    if (!coupleId) return;
    Alert.alert(
      `Delete “${label}”?`,
      'This removes it permanently from your Upcoming Dates list.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setHiddenDates((prev) => {
              const next = prev.includes(key) ? prev : [...prev, key];
              void AsyncStorage.setItem(HIDDEN_DATES_KEY(coupleId), JSON.stringify(next)).catch(() => undefined);
              return next;
            });
            successHaptic();
          },
        },
      ],
    );
  }

  function confirmDelete(item: Memory, isDateOnly = false) {
    Alert.alert(
      isDateOnly ? `Delete “${item.caption || 'this date'}”?` : 'Delete this memory?',
      isDateOnly
        ? 'This permanently deletes the upcoming date for both of you.'
        : 'This removes it from your shared timeline for both of you.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteMemory(item);
              setItems((current) => {
                const next = current.filter((row) => row.id !== item.id);
                if (userId) {
                  const nextUrls = { ...urls };
                  delete nextUrls[item.id];
                  const snapshot: MemoriesSnapshot = {
                    coupleId,
                    pairedSince,
                    partnerName,
                    items: next,
                    urls: nextUrls,
                  };
                  void AsyncStorage.setItem(MEMORIES_CACHE_KEY(userId), JSON.stringify(snapshot)).catch(() => undefined);
                }
                return next;
              });
              if (editing?.id === item.id) resetComposer();
              if (viewerItem?.id === item.id) setViewerItem(null);
              successHaptic();
            } catch (error) {
              Alert.alert('Could not delete', error instanceof Error ? error.message : 'Please try again.');
            }
          },
        },
      ],
    );
  }

  const upcomingDates: { key: string; label: string; days: number; dateStr: string; memory?: Memory }[] = [];
  if (pairedSince && !hiddenDates.includes('pairing')) {
    const d = daysUntilNextAnniversary(pairedSince);
    if (d !== null) upcomingDates.push({ key: 'pairing', label: 'Anniversary', days: d, dateStr: pairedSince });
  }
  for (const item of items) {
    if (!item.memory_date || hiddenDates.includes(item.id)) continue;
    const d = daysUntilNextAnniversary(item.memory_date);
    if (d !== null) {
      upcomingDates.push({
        key: item.id,
        label: item.caption || item.memory_date,
        days: d,
        dateStr: item.memory_date,
        memory: item,
      });
    }
  }
  upcomingDates.sort((a, b) => a.days - b.days);

  const toIsoDate = (offsetDays: number) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + offsetDays);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  async function submitUpcomingEvent() {
    if (!userId || !coupleId || eventBusy) return;
    const cleanTitle = eventTitle.trim();
    const cleanDate = eventDate.trim();
    if (!cleanTitle) {
      Alert.alert('Add an event name', 'Write a short title like “Birthday” or “Next trip”.');
      return;
    }
    if (!isValidCalendarDate(cleanDate)) {
      Alert.alert('Invalid date', 'Use YYYY-MM-DD format (for example, 2027-02-14).');
      return;
    }
    setEventBusy(true);
    try {
      await saveMemory(userId, coupleId, cleanTitle, cleanDate);
      successHaptic();
      setEventTitle('');
      setEventDate('');
      setDateModalOpen(false);
      await refresh();
    } catch (error) {
      Alert.alert('Could not save date', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setEventBusy(false);
    }
  }

  const imageMemories = items.filter((i) => Boolean(i.media_path));
  const photoCount = imageMemories.length;
  const dateOnlyCount = items.length - photoCount;

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 12, 22),
            paddingBottom: Math.max(insets.bottom + 8, 14) + 84,
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Clean editorial header */}
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={styles.title}>Memories</Text>
            <Text style={styles.subtitle}>
              {items.length === 0
                ? 'Private timeline for you two'
                : photoCount > 0 && dateOnlyCount > 0
                  ? `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'} · ${dateOnlyCount} ${dateOnlyCount === 1 ? 'date' : 'dates'}`
                  : photoCount > 0
                    ? `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`
                    : `${dateOnlyCount} ${dateOnlyCount === 1 ? 'date' : 'dates'} saved`}
            </Text>
          </View>
          <View style={styles.headerActions}>
            {coupleId ? (
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel="Add memory"
                onPress={openNewComposer}
                style={styles.addBtn}
              >
                <Ionicons name="add" size={22} color={colors.accent} />
              </ScalePressable>
            ) : null}
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel="Back to Home"
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={19} color={colors.text} />
            </ScalePressable>
          </View>
        </View>

        {loading ? (
          <MemoriesSkeleton />
        ) : !coupleId ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="images-outline" size={22} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>Pair first</Text>
            <Text style={styles.emptySub}>Connect with your partner to start your private timeline together.</Text>
          </View>
        ) : (
          <View style={styles.stack}>
            {/* Upcoming dates & events horizontal strip (add + delete) */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>UPCOMING DATES</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add upcoming date or event"
                  onPress={() => {
                    tapHaptic();
                    setEventTitle('');
                    setEventDate(toIsoDate(7));
                    setDateModalOpen(true);
                  }}
                  style={styles.addDatePill}
                >
                  <Ionicons name="add" size={14} color={colors.accent} />
                  <Text style={styles.addDateText}>Add date</Text>
                </Pressable>
              </View>

              {upcomingDates.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.countdownStrip}
                >
                  {upcomingDates.slice(0, 12).map((entry) => {
                    const isAuthor = Boolean(entry.memory && entry.memory.uploaded_by === userId);
                    const friendly = (() => {
                      const d = new Date(entry.dateStr);
                      if (Number.isNaN(d.getTime())) return entry.dateStr;
                      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                    })();
                    return (
                      <Pressable
                        key={entry.key}
                        accessibilityRole="button"
                        accessibilityLabel={`${entry.label}, ${entry.days === 0 ? 'Today' : `${entry.days} days`}. Long press to delete.`}
                        delayLongPress={380}
                        onLongPress={() => {
                          tapHaptic();
                          if (isAuthor && entry.memory) confirmDelete(entry.memory, true);
                          else hideUpcomingDate(entry.key, entry.label);
                        }}
                        style={({ pressed }) => [
                          styles.countdownCard,
                          pressed && styles.countdownCardPressed,
                        ]}
                      >
                        <Text style={styles.countdownDays}>
                          {entry.days === 0 ? 'Today' : `${entry.days}d`}
                        </Text>
                        <Text style={styles.countdownLabel} numberOfLines={1}>
                          {entry.label}
                        </Text>
                        <Text style={styles.countdownDateSub} numberOfLines={1}>
                          {friendly}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : (
                <Text style={styles.emptyDatesHint}>
                  Save birthdays, trips, and special days for both of you.
                </Text>
              )}
              {upcomingDates.length > 0 ? (
                <Text style={styles.longPressHint}>Long press a card to delete permanently</Text>
              ) : null}
            </View>

            {/* Timeline Feed (image-based memories only; date-only entries live in Upcoming Dates above) */}
            {imageMemories.length ? (
              <View style={styles.feed}>
                {imageMemories.map((item) => {
                  const isMine = item.uploaded_by === userId;
                  const uri = item.media_path ? urls[item.id] : undefined;
                  return (
                    <View key={item.id} style={styles.memoryCard}>
                      {item.media_path ? (
                        uri ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Open photo"
                            onPress={() => { tapHaptic(); setViewerItem(item); }}
                          >
                            <Image source={{ uri }} style={styles.memoryImage} resizeMode="cover" />
                          </Pressable>
                        ) : (
                          <View style={styles.imageFallback}>
                            <Ionicons name="image-outline" size={24} color={colors.textSubtle} />
                            <Text style={styles.meta}>Photo unavailable · pull to refresh</Text>
                          </View>
                        )
                      ) : null}

                      <View style={styles.cardBody}>
                        {item.caption ? <Text style={styles.memoryCaption}>{item.caption}</Text> : null}

                        <View style={styles.metaRow}>
                          <View style={styles.authorRow}>
                            <View style={[styles.authorDot, isMine && styles.authorDotMine]} />
                            <Text style={styles.authorText}>{isMine ? 'You' : firstPartner}</Text>
                            <Text style={styles.metaSep}>·</Text>
                            <Text style={styles.meta} numberOfLines={1}>
                              {formatFriendlyMemoryDate(item.memory_date ?? item.created_at)}
                            </Text>
                          </View>

                          {isMine ? (
                            <View style={styles.iconActions}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Edit memory"
                                onPress={() => startEdit(item)}
                                style={styles.miniAction}
                                hitSlop={6}
                              >
                                <Ionicons name="create-outline" size={16} color={colors.textMuted} />
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Delete memory"
                                onPress={() => confirmDelete(item)}
                                style={styles.miniAction}
                                hitSlop={6}
                              >
                                <Ionicons name="trash-outline" size={16} color={colors.dangerText} />
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIcon}>
                  <Ionicons name="images-outline" size={24} color={colors.accent} />
                </View>
                <Text style={styles.emptyTitle}>Start your timeline</Text>
                <Text style={styles.emptySub}>
                  Save photos, notes, and special dates that only you and {firstPartner} can see.
                </Text>
                <ScalePressable
                  accessibilityRole="button"
                  onPress={openNewComposer}
                  containerStyle={styles.fullWidth}
                  style={styles.primaryBtn}
                >
                  <Ionicons name="add" size={18} color={colors.accent} />
                  <Text style={styles.primaryBtnText}>Add first memory</Text>
                </ScalePressable>
              </View>
            )}
          </View>
        )}
      </ModernRefreshScroll>

      {/* Clean Add / Edit Memory Modal */}
      <Modal
        visible={composerOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={resetComposer}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={resetComposer} />
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>{editing ? 'Edit memory' : 'New memory'}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close composer"
                onPress={resetComposer}
                style={styles.modalClose}
              >
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>

            {!editing ? (
              photo ? (
                <View style={styles.previewWrap}>
                  <Image source={{ uri: photo.uri }} style={styles.preview} resizeMode="cover" />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove selected photo"
                    onPress={() => setPhoto(null)}
                    style={styles.removePhoto}
                  >
                    <Ionicons name="close" size={15} color={colors.text} />
                  </Pressable>
                </View>
              ) : (
                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => void choosePhoto()}
                  containerStyle={styles.fullWidth}
                  style={styles.photoPicker}
                >
                  <Ionicons name="image-outline" size={20} color={colors.accent} />
                  <Text style={styles.photoPickerText}>Choose a photo</Text>
                </ScalePressable>
              )
            ) : null}

            <FocusInput
              value={caption}
              onChangeText={setCaption}
              multiline
              maxLength={2000}
              placeholder="Write a note or little context…"
              accessibilityLabel="Memory caption"
            />
            <FocusInput
              value={date}
              onChangeText={setDate}
              icon="calendar-outline"
              placeholder="YYYY-MM-DD (optional)"
              accessibilityLabel="Memory date"
              autoCapitalize="none"
              maxLength={10}
            />

            <View style={styles.modalActions}>
              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={resetComposer}
                containerStyle={styles.flex}
                style={styles.neutralBtn}
              >
                <Text style={styles.neutralBtnText}>Cancel</Text>
              </ScalePressable>
              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void submit()}
                containerStyle={styles.flex}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>
                  {busy ? 'Saving…' : editing ? 'Save' : 'Add memory'}
                </Text>
              </ScalePressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Add Upcoming Date / Event Modal */}
      <Modal
        visible={dateModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setDateModalOpen(false)}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDateModalOpen(false)} />
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Add upcoming date</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close add date"
                onPress={() => setDateModalOpen(false)}
                style={styles.modalClose}
              >
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>

            <FocusInput
              value={eventTitle}
              onChangeText={setEventTitle}
              maxLength={80}
              placeholder="Event name (e.g. Birthday, Next trip)"
              accessibilityLabel="Upcoming event name"
              autoFocus
            />
            <FocusInput
              value={eventDate}
              onChangeText={setEventDate}
              icon="calendar-outline"
              placeholder="YYYY-MM-DD"
              accessibilityLabel="Upcoming event date"
              autoCapitalize="none"
              maxLength={10}
            />

            <View style={styles.quickDateRow}>
              {[
                { label: 'Today', offset: 0 },
                { label: '+1 week', offset: 7 },
                { label: '+1 month', offset: 30 },
                { label: '+1 year', offset: 365 },
              ].map((chip) => (
                <Pressable
                  key={chip.label}
                  accessibilityRole="button"
                  onPress={() => {
                    tapHaptic();
                    setEventDate(toIsoDate(chip.offset));
                  }}
                  style={styles.quickDateChip}
                >
                  <Text style={styles.quickDateChipText}>{chip.label}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.modalActions}>
              <ScalePressable
                accessibilityRole="button"
                disabled={eventBusy}
                onPress={() => setDateModalOpen(false)}
                containerStyle={styles.flex}
                style={styles.neutralBtn}
              >
                <Text style={styles.neutralBtnText}>Cancel</Text>
              </ScalePressable>
              <ScalePressable
                accessibilityRole="button"
                disabled={eventBusy || !eventTitle.trim() || !eventDate.trim()}
                onPress={() => void submitUpcomingEvent()}
                containerStyle={styles.flex}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>
                  {eventBusy ? 'Saving…' : 'Save date'}
                </Text>
              </ScalePressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Full-screen Photo Viewer Modal */}
      <Modal
        visible={!!viewerItem}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setViewerItem(null)}
      >
        <View style={[styles.viewerRoot, { paddingTop: Math.max(insets.top + 12, 22), paddingBottom: Math.max(insets.bottom + 20, 28) }]}>
          <View style={styles.viewerHead}>
            <Text style={styles.viewerMeta} numberOfLines={1}>
              {viewerItem
                ? `${viewerItem.uploaded_by === userId ? 'You' : firstPartner} · ${formatFriendlyMemoryDate(viewerItem.memory_date ?? viewerItem.created_at)}`
                : ''}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close photo"
              onPress={() => setViewerItem(null)}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={19} color={colors.text} />
            </Pressable>
          </View>
          <View style={styles.viewerStage}>
            {viewerItem && urls[viewerItem.id] ? (
              <Image source={{ uri: urls[viewerItem.id] }} style={styles.viewerImg} resizeMode="contain" />
            ) : null}
          </View>
          {viewerItem?.caption ? (
            <Text style={styles.viewerCaption}>{viewerItem.caption}</Text>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { alignSelf: 'stretch' },
  stack: { gap: 16 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 2,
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
    fontSize: 13.5,
    marginTop: 2,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.30)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  sectionBlock: { gap: 8 },
  sectionLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  countdownStrip: { gap: 10, paddingRight: 8 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addDatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    overflow: 'hidden',
  },
  addDateText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyDatesHint: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12.5,
  },
  countdownCard: {
    minWidth: 124,
    maxWidth: 168,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 2,
  },
  countdownCardPressed: {
    opacity: 0.72,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  longPressHint: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11,
    marginTop: 2,
  },
  countdownDays: {
    fontFamily: fontFamily.bold,
    color: colors.accent,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  countdownLabel: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12.5,
    fontWeight: '500',
  },
  countdownDateSub: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11,
    marginTop: 1,
  },
  quickDateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickDateChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  quickDateChipText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12,
  },

  feed: { gap: 14 },
  memoryCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  memoryImage: { width: '100%', height: 268, backgroundColor: colors.surfaceRaised },
  imageFallback: {
    width: '100%',
    height: 140,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  cardBody: { paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
  memoryCaption: {
    fontFamily: fontFamily.regular,
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  authorRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  authorDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textSubtle },
  authorDotMine: { backgroundColor: colors.accent },
  authorText: { fontFamily: fontFamily.medium, color: '#DCE6E2', fontSize: 12.5, fontWeight: '500' },
  metaSep: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12 },
  meta: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12, flexShrink: 1 },
  iconActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  miniAction: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 22,
    paddingVertical: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 17, fontWeight: '600' },
  emptySub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19.5,
    textAlign: 'center',
    maxWidth: 270,
    marginBottom: 4,
  },

  primaryBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.36)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  neutralBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  neutralBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 9, 8, 0.78)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    backgroundColor: 'rgba(14, 24, 22, 0.98)',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    padding: 20,
    gap: 12,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 18, fontWeight: '600' },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoPicker: {
    width: '100%',
    height: 92,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(45, 212, 191, 0.34)',
    backgroundColor: 'rgba(45, 212, 191, 0.06)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  photoPickerText: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 14, fontWeight: '500' },
  previewWrap: { position: 'relative', borderRadius: 16, overflow: 'hidden' },
  preview: { width: '100%', height: 172 },
  removePhoto: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(9, 16, 15, 0.80)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 2 },

  viewerRoot: {
    flex: 1,
    backgroundColor: '#050908',
    paddingHorizontal: 20,
    justifyContent: 'space-between',
    gap: 14,
  },
  viewerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  viewerMeta: { flex: 1, fontFamily: fontFamily.medium, color: colors.textMuted, fontSize: 13 },
  viewerStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewerImg: { width: '100%', height: '100%' },
  viewerCaption: {
    fontFamily: fontFamily.regular,
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
});
