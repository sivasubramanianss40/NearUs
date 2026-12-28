import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, InteractionManager, Linking, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Avatar } from '@/components/ui/Avatar';
import { supabase, uniqueChannelName } from '@/services/supabase';
import {
  acceptInvitation,
  createInvitation,
  describeHeartbeatDelivery,
  endPairing,
  loadPairing,
  loadRecentHeartbeats,
  rejectInvitation,
  sendHeartbeat,
  type HeartbeatEvent,
  type HeartbeatType,
  type Pairing,
  type PairingInvitation,
} from '@/services/pairing';
import { getAvatarUrl, removeProfileAvatar, uploadProfileAvatar } from '@/services/profile';
import { loadSharedLocations } from '@/services/location';
import { formatTelemetry } from '@/services/telemetry';
import { loadRecentCalls, startCall, type CallSession } from '@/services/calls';
import { openCallOverlay } from '@/services/callOverlay';
import { logSecurityEvent } from '@/services/security';
import { stopBackgroundLocationUpdates } from '@/services/backgroundLocation';
import { clearNearUsWidget } from '@/services/widget';
import {
  clearCachedAccount,
  loadOrCreateProfile,
  readCachedAccount,
  resolveConnectedUser,
  writeCachedAccount,
} from '@/services/sessionCache';
import { unregisterPushDevice } from '@/services/notifications';
import { errorHaptic, successHaptic, tapHaptic } from '@/services/haptics';
import { InviteQrCard } from '@/components/InviteQrCard';
import { QrScannerModal } from '@/components/QrScannerModal';
import { FocusInput, ModernRefreshScroll, PairingBond, ScalePressable } from '@/components/ui/UiBundle';
import { distanceKm, extractInviteCode, formatDaysTogether, formatRelativeTime, isValidInviteCode } from '@/utils/format';
import { colors, fontFamily, radius } from '@/theme/tokens';
import { Alert } from '@/services/alert';

const SETTINGS_ROUTE = '/(tabs)/settings' as unknown as Href;
const MEETUP_ROUTE = '/meetup' as unknown as Href;
const ORBIT_ROUTE = '/(tabs)/orbit' as unknown as Href;
const MEMORIES_ROUTE = '/(tabs)/memories' as unknown as Href;
const LIVE_ROUTE = '/(tabs)/live' as unknown as Href;

const QUICK_PINGS: { type: Exclude<HeartbeatType, 'custom'>; label: string }[] = [
  { type: 'thinking_of_you', label: 'Thinking' },
  { type: 'hug', label: 'Hug' },
  { type: 'missing_you', label: 'Miss you' },
];

function describeHeartbeat(event: HeartbeatEvent, fromMe: boolean, partnerName: string) {
  if (event.event_type === 'custom') return event.message ?? 'sent a note';
  const wording: Record<Exclude<HeartbeatType, 'custom'>, string> = {
    thinking_of_you: fromMe ? 'Thinking of you' : 'is thinking of you',
    hug: fromMe ? 'Sent a hug' : 'sent a hug',
    kiss: fromMe ? 'Sent a kiss' : 'sent a kiss',
    good_morning: fromMe ? 'Good morning' : 'said good morning',
    good_night: fromMe ? 'Good night' : 'said good night',
    missing_you: fromMe ? 'Miss you' : 'misses you',
  };
  return fromMe ? wording[event.event_type] : `${partnerName} ${wording[event.event_type]}`;
}

function callStatusLabel(call: CallSession, userId: string | null): { text: string; missed: boolean } {
  const incoming = call.callee_id === userId;
  if (call.status === 'missed') return { text: incoming ? 'Missed' : 'No answer', missed: true };
  if (call.status === 'declined') return { text: 'Declined', missed: true };
  if (call.status === 'ringing') return { text: incoming ? 'Ringing' : 'Calling', missed: false };
  if (call.status === 'active') return { text: 'Active', missed: false };
  return { text: incoming ? 'Incoming' : 'Outgoing', missed: false };
}

const CALLS_CACHE_KEY = (uid: string) => `nearus.cache.recent-calls.${uid}`;

export default function ConnectScreen() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState<string | null>(null);
  const [partnerAvatarUrl, setPartnerAvatarUrl] = useState<string | null>(null);
  const [heroSize, setHeroSize] = useState({ w: 0, h: 0 });
  const [partnerTelemetry, setPartnerTelemetry] = useState('');
  const [partnerDistKm, setPartnerDistKm] = useState<number | null>(null);
  const [heartbeats, setHeartbeats] = useState<HeartbeatEvent[]>([]);
  const [recentCalls, setRecentCalls] = useState<CallSession[]>([]);
  const [quickNote, setQuickNote] = useState('');
  const [invitation, setInvitation] = useState<PairingInvitation | null>(null);
  const [inviteCode, setInviteCode] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const firstPartner = partnerName?.trim().split(' ')[0] || 'Partner';
  const coupleId = pairing?.id ?? null;

  const hydrate = useCallback(async () => {
    const cached = await readCachedAccount();
    if (!cached) return;
    setUserId(cached.userId);
    setEmail(cached.email);
    setName(cached.displayName);
    setSavedName(cached.displayName);
    setAvatarPath(cached.avatarPath);
    setAvatarUrl(cached.avatarUrl);
    setPairing(cached.pairing);
    setPartnerId(cached.partnerId);
    setPartnerName(cached.partnerName);
    setPartnerAvatarUrl(cached.partnerAvatarUrl);
    setPartnerDistKm(cached.distanceKm);
    setHeartbeats(cached.heartbeats);
    try {
      const rawCalls = await AsyncStorage.getItem(CALLS_CACHE_KEY(cached.userId));
      if (rawCalls) {
        const parsed = JSON.parse(rawCalls) as CallSession[];
        if (Array.isArray(parsed)) setRecentCalls(parsed);
      }
    } catch {
      // Ignore cache read error.
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!supabase) { setRefreshing(false); return; }
    try {
      const user = await resolveConnectedUser();
      if (!user) return;
      const [profile, currentPairing] = await Promise.all([
        loadOrCreateProfile(user),
        loadPairing(user.id).catch(() => null),
      ]);
      const pId = currentPairing
        ? (currentPairing.pairing.user_one === user.id ? currentPairing.pairing.user_two : currentPairing.pairing.user_one)
        : null;
      const [myAv, pAv, recent, callsRes, locs] = await Promise.all([
        getAvatarUrl(profile.avatar_url),
        getAvatarUrl(currentPairing?.partner.avatar_url),
        currentPairing ? loadRecentHeartbeats(currentPairing.pairing.id).catch(() => null) : Promise.resolve([]),
        currentPairing && supabase
          ? supabase
              .from('call_sessions')
              .select('id,couple_id,caller_id,callee_id,call_type,room_name,status,started_at,answered_at,ended_at')
              .eq('couple_id', currentPairing.pairing.id)
              .order('started_at', { ascending: false })
              .limit(5)
          : Promise.resolve({ data: [] as CallSession[], error: null }),
        currentPairing && pId ? loadSharedLocations(user.id, pId).catch(() => []) : Promise.resolve([]),
      ]);
      const calls = callsRes && !callsRes.error && Array.isArray(callsRes.data)
        ? (callsRes.data as CallSession[])
        : null;

      const mineLoc = locs.find((p) => p.user_id === user.id);
      const partnerLoc = locs.find((p) => p.user_id === pId);
      const dKm = mineLoc && partnerLoc ? distanceKm(mineLoc.latitude, mineLoc.longitude, partnerLoc.latitude, partnerLoc.longitude) : null;

      setUserId(user.id);
      setEmail(user.email ?? null);
      setName(profile.display_name);
      setSavedName(profile.display_name);
      setAvatarPath(profile.avatar_url);
      if (myAv) {
        setAvatarUrl(myAv);
      } else if (!profile.avatar_url) {
        setAvatarUrl(null);
      }
      setPairing(currentPairing?.pairing ?? null);
      setPartnerId(pId);
      setPartnerName(currentPairing?.partner.display_name ?? null);
      setPartnerAvatarUrl(pAv);
      setPartnerDistKm(dKm);
      setPartnerTelemetry(partnerLoc ? formatTelemetry(partnerLoc) : '');
      if (recent !== null) setHeartbeats(recent);
      if (calls !== null) {
        setRecentCalls(calls);
        void AsyncStorage.setItem(CALLS_CACHE_KEY(user.id), JSON.stringify(calls)).catch(() => undefined);
      }

      const prev = await readCachedAccount(user.id);
      await writeCachedAccount({
        userId: user.id,
        email: user.email ?? null,
        displayName: profile.display_name,
        avatarPath: profile.avatar_url,
        avatarUrl: myAv,
        pairing: currentPairing?.pairing ?? null,
        partnerId: pId,
        partnerName: currentPairing?.partner.display_name ?? null,
        partnerAvatarUrl: pAv,
        heartbeats: recent ?? prev?.heartbeats ?? [],
        memoryCount: prev?.memoryCount ?? 0,
        memoryThumbs: prev?.memoryThumbs ?? [],
        distanceKm: dKm ?? prev?.distanceKm ?? null,
        partnerLastSeen: partnerLoc?.updated_at ?? prev?.partnerLastSeen ?? null,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // Keep cached state seamlessly.
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void hydrate(); }, [hydrate]);
  useFocusEffect(useCallback(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      void refresh();
    });
    return () => task.cancel();
  }, [refresh]));

  // Live updates for recent moments inside Connect.
  useEffect(() => {
    if (!coupleId || !supabase) return;
    const ch = supabase
      .channel(uniqueChannelName(`connect-hb:${coupleId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'heartbeat_events', filter: `couple_id=eq.${coupleId}` }, () => {
        void loadRecentHeartbeats(coupleId).then(setHeartbeats).catch(() => undefined);
      })
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [coupleId]);

  async function sendMoment(type: HeartbeatType, text?: string) {
    if (!coupleId || sending) return;
    if (type === 'custom' && !text?.trim()) return;
    tapHaptic();
    setSending(true);
    try {
      const { delivery } = await sendHeartbeat(type, text?.trim());
      const label = type === 'custom'
        ? 'Note'
        : (QUICK_PINGS.find((p) => p.type === type)?.label ?? 'Moment');
      const verdict = describeHeartbeatDelivery(label, partnerName, delivery);
      if (verdict.delivered) {
        successHaptic();
      } else {
        errorHaptic();
        Alert.alert('Delivery update', verdict.message);
      }
      if (type === 'custom') setQuickNote('');
      const updated = await loadRecentHeartbeats(coupleId).catch(() => null);
      if (updated) setHeartbeats(updated);
    } catch (error) {
      errorHaptic();
      Alert.alert('Could not send', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setSending(false);
    }
  }

  async function beginCall(type: 'audio' | 'video') {
    if (busy) return;
    tapHaptic();
    setBusy(true);
    try {
      const id = await startCall(type);
      openCallOverlay(id);
    } catch (error) {
      Alert.alert('Could not start call', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function saveProfile() {
    if (!supabase || !userId || busy) return;
    const clean = name.trim();
    if (!clean || clean.length > 80) return Alert.alert('Check your name', 'Use 1 to 80 characters.');
    setBusy(true);
    try {
      const { error } = await supabase.from('profiles').update({ display_name: clean }).eq('id', userId);
      if (error) throw error;
      setName(clean);
      setSavedName(clean);
      setShowProfileEdit(false);
      successHaptic();
      await refresh();
    } catch (error) {
      Alert.alert('Could not save profile', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function pickAvatar() {
    if (busy || uploadingPhoto) return;
    tapHaptic();
    const uid = userId ?? (await resolveConnectedUser().catch(() => null))?.id ?? null;
    if (!uid) {
      return Alert.alert('Sign in required', 'Please sign in again before uploading a photo.');
    }
    if (Platform.OS === 'ios') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        return Alert.alert('Photo permission needed', 'Allow photo access in Settings to upload your profile picture.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => void Linking.openSettings() },
        ]);
      }
    }
    let res: ImagePicker.ImagePickerResult;
    try {
      res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.85,
        base64: true,
      });
    } catch (pickerError) {
      Alert.alert('Could not open photo picker', pickerError instanceof Error ? pickerError.message : 'Please try again.');
      return;
    }
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    setUploadingPhoto(true);
    setBusy(true);
    try {
      const path = await uploadProfileAvatar(uid, avatarPath, asset);
      setUserId(uid);
      setAvatarPath(path);
      const nextSigned = await getAvatarUrl(path);
      setAvatarUrl(nextSigned ?? asset.uri);
      successHaptic();
      Alert.alert(
        'Photo updated',
        partnerName
          ? `${firstPartner} will now see this photo behind their greeting on Home.`
          : 'Your profile photo is updated.',
      );
      void refresh();
    } catch (error) {
      Alert.alert('Could not update photo', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setUploadingPhoto(false);
      setBusy(false);
    }
  }

  async function clearAvatar() {
    if (!userId || !avatarPath || busy) return;
    setBusy(true);
    try {
      await removeProfileAvatar(userId, avatarPath);
      setAvatarPath(null);
      setAvatarUrl(null);
      await refresh();
    } catch (error) {
      Alert.alert('Could not remove photo', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  async function makeInvitation() {
    if (busy) return;
    tapHaptic();
    setBusy(true);
    setCreatingInvite(true);
    try {
      const created = await createInvitation();
      if (!created) throw new Error('No code returned.');
      setInvitation(created);
      successHaptic();
    } catch (error) {
      Alert.alert('Could not create invitation', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setCreatingInvite(false);
      setBusy(false);
    }
  }

  async function joinWithCode(explicit?: string) {
    if (busy) return;
    const code = extractInviteCode(explicit ?? inviteCode);
    if (!isValidInviteCode(code)) return Alert.alert('Check the code', 'Enter format 12345678-abcd-1234 or scan a QR code.');
    setBusy(true);
    try {
      await acceptInvitation(code);
      void logSecurityEvent('paired');
      successHaptic();
      setInviteCode('');
      setInvitation(null);
      await refresh();
      Alert.alert('Paired', 'Your private NearUs space is now connected.');
    } catch (error) {
      Alert.alert('Could not accept', error instanceof Error ? error.message : 'Please check the code.');
    } finally { setBusy(false); }
  }

  async function decline() {
    const code = extractInviteCode(inviteCode);
    if (!isValidInviteCode(code)) return;
    setBusy(true);
    try {
      await rejectInvitation(code);
      setInviteCode('');
      Alert.alert('Declined', 'Invitation cancelled.');
    } catch (error) {
      Alert.alert('Could not decline', error instanceof Error ? error.message : 'Try again.');
    } finally { setBusy(false); }
  }

  function confirmUnpair() {
    Alert.alert('End pairing?', 'This ends shared access for both accounts and pauses location sharing.', [
      { text: 'Keep pairing', style: 'cancel' },
      {
        text: 'End pairing',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await stopBackgroundLocationUpdates();
            await endPairing();
            void logSecurityEvent('unpaired');
            await clearNearUsWidget().catch(() => undefined);
            await refresh();
          } catch (error) {
            Alert.alert('Could not unpair', error instanceof Error ? error.message : 'Try again.');
          } finally { setBusy(false); }
        },
      },
    ]);
  }

  async function signOut() {
    if (!supabase) return;
    await Promise.allSettled([
      stopBackgroundLocationUpdates(),
      clearNearUsWidget(),
      unregisterPushDevice(),
      clearCachedAccount(userId ?? undefined),
    ]);
    await supabase.auth.signOut().catch(() => supabase?.auth.signOut({ scope: 'local' }));
    router.replace('/(auth)/sign-in');
  }

  const together = pairing ? formatDaysTogether(pairing.created_at) : '';
  const distLabel = partnerDistKm !== null
    ? (partnerDistKm < 1 ? `${Math.round(partnerDistKm * 1000)} m` : `${partnerDistKm.toFixed(1)} km`)
    : null;
  const isDirtyName = name.trim().length > 0 && name.trim() !== savedName;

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
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Minimal header */}
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={styles.title}>Connect</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {partnerName ? `Connected with ${firstPartner}` : (email ?? 'Calls, pairing & moments')}
            </Text>
          </View>
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Open Settings"
            onPress={() => { tapHaptic(); router.push(SETTINGS_ROUTE); }}
            style={styles.headerBtn}
          >
            <Ionicons name="settings-outline" size={19} color={colors.text} />
          </ScalePressable>
        </View>

        <View style={styles.stack}>
          {/* Partner Connection Hero Card */}
          {partnerName && pairing ? (
            <View
              style={styles.heroCard}
              onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                const w = Math.ceil(width);
                const h = Math.ceil(height);
                setHeroSize((prev) => (Math.abs(prev.w - w) > 1 || Math.abs(prev.h - h) > 1 ? { w, h } : prev));
              }}
            >
              {partnerAvatarUrl ? (
                <View style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Image
                    source={{ uri: partnerAvatarUrl }}
                    fadeDuration={0}
                    style={styles.heroBgImg}
                    resizeMode="cover"
                    blurRadius={18}
                    onError={() => setPartnerAvatarUrl(null)}
                  />
                  {heroSize.w > 0 && heroSize.h > 0 ? (
                    <Svg
                      key={`${heroSize.w}x${heroSize.h}`}
                      style={StyleSheet.absoluteFill}
                      width={heroSize.w}
                      height={heroSize.h}
                      viewBox={`0 0 ${heroSize.w} ${heroSize.h}`}
                    >
                      <Defs>
                        <LinearGradient
                          id="connectHeroScrim"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2={heroSize.h}
                          gradientUnits="userSpaceOnUse"
                        >
                          <Stop offset="0%" stopColor="#09100F" stopOpacity="0.46" />
                          <Stop offset="52%" stopColor="#09100F" stopOpacity="0.72" />
                          <Stop offset="100%" stopColor="#09100F" stopOpacity="0.94" />
                        </LinearGradient>
                      </Defs>
                      <Rect x="0" y="0" width={heroSize.w} height={heroSize.h} fill="url(#connectHeroScrim)" />
                    </Svg>
                  ) : (
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(9, 16, 15, 0.72)' }]} />
                  )}
                </View>
              ) : null}

              <View style={styles.partnerRow}>
                <View style={styles.partnerAvatarWrap}>
                  <Avatar uri={partnerAvatarUrl} name={partnerName} size={52} accent borderWidth={1.5} />
                  <View style={styles.onlineDot} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.partnerName} numberOfLines={1}>{partnerName}</Text>
                  <Text style={styles.partnerMeta} numberOfLines={1}>{together || 'Connected'}</Text>
                </View>
                <View style={styles.liveBadge}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveBadgeText}>Paired</Text>
                </View>
              </View>

              {/* Reachability Strip (distance & telemetry only) */}
              {distLabel || partnerTelemetry ? (
                <View style={styles.statusChips}>
                  {distLabel ? (
                    <View style={styles.infoChip}>
                      <Ionicons name="location-outline" size={12} color={colors.accent} />
                      <Text style={styles.infoChipText}>{distLabel}</Text>
                    </View>
                  ) : null}
                  {partnerTelemetry ? (
                    <View style={styles.infoChip}>
                      <Ionicons name="battery-half-outline" size={12} color={colors.textMuted} />
                      <Text style={styles.infoChipMuted} numberOfLines={1}>{partnerTelemetry}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.rowGap}>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void beginCall('audio')}
                  containerStyle={styles.flex}
                  style={partnerAvatarUrl ? styles.heroNeutralBtn : styles.neutralBtn}
                >
                  <Ionicons name="call-outline" size={16} color={colors.text} />
                  <Text style={styles.neutralBtnText}>Audio call</Text>
                </ScalePressable>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void beginCall('video')}
                  containerStyle={styles.flex}
                  style={partnerAvatarUrl ? styles.heroPrimaryBtn : styles.primaryBtn}
                >
                  <Ionicons name="videocam-outline" size={17} color={colors.accent} />
                  <Text style={styles.primaryBtnText}>Video call</Text>
                </ScalePressable>
              </View>

              {/* 4 Compact Space Shortcuts */}
              <View style={styles.shortcutsRow}>
                {[
                  { label: 'Orbit', icon: 'navigate-outline' as const, route: ORBIT_ROUTE },
                  { label: 'Meet-up', icon: 'qr-code-outline' as const, route: MEETUP_ROUTE },
                  { label: 'Live', icon: 'radio-outline' as const, route: LIVE_ROUTE },
                  { label: 'Memories', icon: 'images-outline' as const, route: MEMORIES_ROUTE },
                ].map((item) => (
                  <ScalePressable
                    key={item.label}
                    accessibilityRole="button"
                    onPress={() => { tapHaptic(); router.push(item.route); }}
                    containerStyle={styles.flex}
                    style={partnerAvatarUrl ? styles.heroShortcutTile : styles.shortcutTile}
                  >
                    <Ionicons name={item.icon} size={15} color={colors.accent} />
                    <Text style={styles.shortcutText} numberOfLines={1}>{item.label}</Text>
                  </ScalePressable>
                ))}
              </View>
            </View>
          ) : (
            /* Unpaired — Emotional Living Bonding & Invitation Card */
            <View style={styles.bondCard}>
              <View style={styles.bondHead}>
                <Text style={styles.bondTitle}>
                  {invitation ? 'Your private invite is live' : 'Bring your person closer'}
                </Text>
                <Text style={styles.bondSub}>
                  {invitation
                    ? 'Share this 24-hour code or QR with your partner. NearUs connects the moment they accept.'
                    : 'Create a private invitation code or scan theirs to begin your shared space.'}
                </Text>
              </View>

              <PairingBond
                mode={creatingInvite ? 'creating' : invitation ? 'waiting' : 'idle'}
              />

              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void makeInvitation()}
                containerStyle={styles.fullWidth}
                style={styles.primaryBtn}
              >
                <Ionicons name="qr-code-outline" size={17} color={colors.accent} />
                <Text style={styles.primaryBtnText}>
                  {creatingInvite ? 'Creating code…' : invitation ? 'Refresh invitation code' : 'Create invitation code'}
                </Text>
              </ScalePressable>

              {invitation ? (
                <View style={styles.codeBox}>
                  <InviteQrCard code={invitation.invitation_code} />
                  <Text selectable numberOfLines={1} adjustsFontSizeToFit style={styles.code}>
                    {invitation.invitation_code}
                  </Text>
                  <Text style={styles.meta}>
                    Expires {new Date(invitation.invitation_expires_at).toLocaleString()}
                  </Text>
                  <ScalePressable
                    accessibilityRole="button"
                    onPress={() => void Share.share({
                      message: `Join me on NearUs: ${invitation.invitation_code} (nearus://join?code=${encodeURIComponent(invitation.invitation_code)})`,
                    })}
                    containerStyle={styles.fullWidth}
                    style={styles.neutralBtn}
                  >
                    <Ionicons name="share-outline" size={16} color={colors.text} />
                    <Text style={styles.neutralBtnText}>Share invite link</Text>
                  </ScalePressable>
                </View>
              ) : null}

              <View style={styles.divider} />

              <FocusInput
                label="Have a code?"
                icon="key-outline"
                value={inviteCode}
                onChangeText={setInviteCode}
                placeholder="12345678-abcd-1234"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={120}
              />

              <View style={styles.rowGap}>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => setScannerOpen(true)}
                  containerStyle={styles.flex}
                  style={styles.neutralBtn}
                >
                  <Ionicons name="scan-outline" size={16} color={colors.text} />
                  <Text style={styles.neutralBtnText}>Scan QR</Text>
                </ScalePressable>
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy || !inviteCode.trim()}
                  onPress={() => void joinWithCode()}
                  containerStyle={styles.flex}
                  style={styles.primaryBtn}
                >
                  <Ionicons name="checkmark-outline" size={17} color={colors.accent} />
                  <Text style={styles.primaryBtnText}>Accept</Text>
                </ScalePressable>
              </View>

              {inviteCode.trim() ? (
                <Pressable accessibilityRole="button" onPress={() => void decline()} style={styles.textLinkBtn}>
                  <Text style={styles.textLinkMuted}>Decline invitation</Text>
                </Pressable>
              ) : null}
            </View>
          )}

          {/* Live Quick Send + Recent Moments Hub */}
          {partnerName && coupleId ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Moments</Text>
              <View style={styles.quickPingRow}>
                {QUICK_PINGS.map((ping) => (
                  <Pressable
                    key={ping.type}
                    accessibilityRole="button"
                    disabled={sending}
                    onPress={() => void sendMoment(ping.type)}
                    style={[styles.quickChip, styles.flex]}
                  >
                    <Text style={styles.quickChipText} numberOfLines={1}>{ping.label}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.noteRow}>
                <FocusInput
                  containerStyle={styles.flex}
                  value={quickNote}
                  onChangeText={setQuickNote}
                  placeholder={`Send a note to ${firstPartner}…`}
                  maxLength={240}
                  returnKeyType="send"
                  onSubmitEditing={() => void sendMoment('custom', quickNote)}
                />
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel="Send note"
                  disabled={sending || !quickNote.trim()}
                  onPress={() => void sendMoment('custom', quickNote)}
                  style={styles.sendCircle}
                >
                  <Ionicons name="paper-plane-outline" size={17} color={colors.accent} />
                </ScalePressable>
              </View>

              {heartbeats.length ? (
                <View style={styles.momentList}>
                  {heartbeats.slice(0, 6).map((event, idx) => {
                    const fromMe = event.sender_id === userId;
                    return (
                      <View
                        key={event.id}
                        style={[styles.momentRow, idx === Math.min(heartbeats.length, 6) - 1 && styles.momentRowLast]}
                      >
                        <View style={[styles.momentDot, fromMe && styles.momentDotMine]} />
                        <Text style={styles.momentText} numberOfLines={2}>
                          {describeHeartbeat(event, fromMe, firstPartner)}
                        </Text>
                        <Text style={styles.momentTime}>{formatRelativeTime(event.created_at)}</Text>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <Text style={styles.meta}>Your recent notes and affection taps appear here live.</Text>
              )}
            </View>
          ) : null}

          {/* Recent Call History */}
          {partnerName && recentCalls.length ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Recent calls</Text>
              <View style={styles.momentList}>
                {recentCalls.map((call, idx) => {
                  const status = callStatusLabel(call, userId);
                  return (
                    <View
                      key={call.id}
                      style={[styles.momentRow, idx === recentCalls.length - 1 && styles.momentRowLast]}
                    >
                      <Ionicons
                        name={call.call_type === 'audio' ? 'call-outline' : call.call_type === 'audio_listen' ? 'mic-outline' : 'videocam-outline'}
                        size={16}
                        color={status.missed ? colors.dangerText : colors.accent}
                      />
                      <View style={styles.flex}>
                        <Text style={[styles.callTitle, status.missed && styles.callMissed]}>
                          {call.call_type === 'camera_front' || call.call_type === 'camera_back'
                            ? 'Camera view'
                            : call.call_type === 'audio_listen'
                              ? 'Audio check-in'
                              : call.call_type === 'video'
                                ? 'Video call'
                                : 'Audio call'} · {status.text}
                        </Text>
                        <Text style={styles.meta}>{formatRelativeTime(call.started_at)}</Text>
                      </View>
                      <ScalePressable
                        accessibilityRole="button"
                        accessibilityLabel={`Call back (${call.call_type})`}
                        disabled={busy}
                        onPress={() => void beginCall(call.call_type === 'audio' || call.call_type === 'audio_listen' ? 'audio' : 'video')}
                        style={styles.callBackBtn}
                      >
                        <Ionicons name="call-outline" size={14} color={colors.accent} />
                      </ScalePressable>
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* Mutual Profile Photo Card */}
          <View style={styles.card}>
            <Pressable
              accessibilityRole="button"
              onPress={() => { tapHaptic(); setShowProfileEdit((v) => !v); }}
              style={styles.profileSummary}
            >
              <Avatar uri={avatarUrl} name={savedName} size={42} />
              <View style={styles.flex}>
                <Text style={styles.rowTitle} numberOfLines={1}>{savedName || 'Your profile'}</Text>
                <Text style={styles.cardSub} numberOfLines={1}>
                  {partnerName ? `Shown behind ${firstPartner}’s greeting on Home` : (email ?? 'Add your name & photo')}
                </Text>
              </View>
              <Ionicons
                name={showProfileEdit ? 'chevron-up' : 'chevron-down'}
                size={17}
                color={colors.textSubtle}
              />
            </Pressable>

            {showProfileEdit ? (
              <View style={styles.profileExpand}>
                <View style={styles.divider} />
                <View style={styles.rowGap}>
                  <ScalePressable
                    accessibilityRole="button"
                    disabled={busy || uploadingPhoto}
                    onPress={() => void pickAvatar()}
                    containerStyle={styles.flex}
                    style={[styles.neutralBtn, uploadingPhoto && styles.uploadingBtn]}
                  >
                    {uploadingPhoto ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <Ionicons name="camera-outline" size={16} color={colors.text} />
                    )}
                    <Text style={styles.neutralBtnText}>
                      {uploadingPhoto ? 'Uploading…' : avatarUrl ? 'Change photo' : 'Upload photo'}
                    </Text>
                  </ScalePressable>
                  {avatarPath ? (
                    <ScalePressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void clearAvatar()}
                      style={styles.iconDangerBtn}
                    >
                      <Ionicons name="trash-outline" size={16} color={colors.dangerText} />
                    </ScalePressable>
                  ) : null}
                </View>

                <FocusInput
                  label="Display name"
                  icon="person-outline"
                  value={name}
                  onChangeText={setName}
                  maxLength={80}
                />

                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy || !isDirtyName}
                  onPress={() => void saveProfile()}
                  containerStyle={styles.fullWidth}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>Save profile</Text>
                </ScalePressable>
              </View>
            ) : null}
          </View>

          {/* Grouped Account Actions */}
          <View style={styles.card}>
            {partnerName ? (
              <>
                <Pressable accessibilityRole="button" disabled={busy} onPress={confirmUnpair} style={styles.actionRow}>
                  <Ionicons name="unlink-outline" size={17} color={colors.textMuted} />
                  <Text style={styles.actionRowText}>End pairing</Text>
                  <Ionicons name="chevron-forward" size={15} color={colors.textSubtle} />
                </Pressable>
                <View style={styles.divider} />
              </>
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => void signOut()} style={styles.actionRow}>
              <Ionicons name="log-out-outline" size={17} color={colors.dangerText} />
              <Text style={styles.actionRowDanger}>Sign out</Text>
              <Ionicons name="chevron-forward" size={15} color={colors.textSubtle} />
            </Pressable>
          </View>
        </View>
      </ModernRefreshScroll>

      <QrScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanCode={(code) => { setInviteCode(code); void joinWithCode(code); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  stack: { gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  fullWidth: { alignSelf: 'stretch' },
  rowGap: { flexDirection: 'row', gap: 10, width: '100%' },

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
  headerBtn: {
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

  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    padding: 18,
    gap: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  heroBgImg: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  heroNeutralBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(9, 16, 15, 0.56)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  heroPrimaryBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(13, 38, 35, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.44)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  heroShortcutTile: {
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(9, 16, 15, 0.48)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  partnerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  partnerAvatarWrap: { position: 'relative' },
  partnerAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: 'rgba(45, 212, 191, 0.45)',
  },
  avatarFallback: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDot: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  partnerName: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: -0.25,
  },
  partnerMeta: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    marginTop: 1,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    overflow: 'hidden',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  liveBadgeText: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 11, fontWeight: '500' },

  statusChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  infoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  infoChipText: { fontFamily: fontFamily.medium, color: '#DCE6E2', fontSize: 11.5, fontWeight: '500' },
  infoChipMuted: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 11 },

  shortcutsRow: { flexDirection: 'row', gap: 8 },
  shortcutTile: {
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  shortcutText: {
    fontFamily: fontFamily.medium,
    color: '#DCE6E2',
    fontSize: 10.5,
    fontWeight: '500',
  },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  bondCard: {
    backgroundColor: colors.surface,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.22)',
    paddingHorizontal: 18,
    paddingVertical: 20,
    gap: 14,
  },
  bondHead: {
    alignItems: 'center',
    gap: 6,
  },
  bondTitle: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.35,
    textAlign: 'center',
  },
  bondSub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 280,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 15.5,
    fontWeight: '600',
    letterSpacing: -0.15,
  },
  cardSub: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12.5, marginTop: 1 },
  meta: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 11.5 },
  divider: { height: 1, backgroundColor: 'rgba(255, 255, 255, 0.06)' },

  quickPingRow: { flexDirection: 'row', gap: 8, width: '100%' },
  quickChip: {
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(45, 212, 191, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  quickChipText: { fontFamily: fontFamily.medium, color: colors.accent, fontSize: 12.5, fontWeight: '500' },

  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sendCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  codeBox: {
    backgroundColor: colors.input,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    alignItems: 'center',
    gap: 10,
  },
  code: {
    fontFamily: fontFamily.bold,
    color: colors.accent,
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: 0.9,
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
    paddingHorizontal: 14,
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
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
  iconDangerBtn: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  textLinkBtn: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  textLinkMuted: { fontFamily: fontFamily.medium, color: colors.textSubtle, fontSize: 13 },

  momentList: { gap: 0 },
  momentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  momentRowLast: { borderBottomWidth: 0, paddingBottom: 2 },
  momentDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textSubtle },
  momentDotMine: { backgroundColor: colors.accent },
  momentText: { flex: 1, fontFamily: fontFamily.regular, color: colors.text, fontSize: 13.5, lineHeight: 18 },
  momentTime: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 11.5 },
  callTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 13.5, fontWeight: '500' },
  callMissed: { color: colors.dangerText },
  callBackBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },

  profileSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  myAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  myAvatarFallback: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 15, fontWeight: '600' },
  profileExpand: { gap: 12 },
  uploadingBtn: { opacity: 0.72, borderColor: 'rgba(45, 212, 191, 0.34)' },

  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  actionRowText: { flex: 1, fontFamily: fontFamily.medium, color: colors.text, fontSize: 14.5, fontWeight: '500' },
  actionRowDanger: { flex: 1, fontFamily: fontFamily.medium, color: colors.dangerText, fontSize: 14.5, fontWeight: '500' },
});
