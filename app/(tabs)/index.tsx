import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { DotMatrixText } from '@/components/ui/DotMatrixText';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { registerPushDevice, unregisterPushDevice, dispatchEmergencyNotification } from '@/services/notifications';
import { startEmergency } from '@/services/emergency';
import { describeHeartbeatDelivery, loadPairing, loadRecentHeartbeats, sendHeartbeat, type HeartbeatEvent, type HeartbeatType, type Pairing } from '@/services/pairing';
import { getAvatarUrl, uploadProfileAvatar } from '@/services/profile';
import { loadSharedLocations, loadSharingPreferences, publishCurrentLocation, type LocationUpdate } from '@/services/location';
import { getMemoryUrl, loadMemories } from '@/services/memories';
import { fetchPartnerProtectStatus } from '@/services/protectMyLove';
import {
  getTimeGreeting,
  loadOrCreateProfile,
  readCachedAccount,
  resolveConnectedUser,
  writeCachedAccount,
  type CachedAccountState,
} from '@/services/sessionCache';
import {
  clearNearUsWidget,
  updateNearUsEmergencyWidget,
  updateNearUsLastMetWidget,
  updateNearUsOrbitWidget,
  updateNearUsWidget,
} from '@/services/widget';
import { daysSinceLastMet, defaultMeetupState, formatLastMetPrecise, loadMeetupState, type MeetupState } from '@/services/meetup';
import { errorHaptic, successHaptic, tapHaptic, warningHaptic } from '@/services/haptics';
import { daysUntilNextAnniversary, distanceKm, formatDaysTogether, formatRelativeTime, isLocationStale } from '@/utils/format';
import { AffectionIcon, FocusInput, ModernButton, ModernRefreshScroll, NavIcon, NearUsLogo, PairingBond, ScalePressable } from '@/components/ui/UiBundle';
import { Avatar } from '@/components/ui/Avatar';
import { markBootReady } from '@/services/bootState';
import { colors, fontFamily, radius, spacing } from '@/theme/tokens';
import { Alert } from '@/services/alert';
import {
  DEFAULT_HERO_ADJUST,
  HeroPhotoAdjustModal,
  computeHeroImageStyle,
  type HeroPhotoAdjust,
} from '@/components/HeroPhotoAdjustModal';
import {
  getGreetingVeil,
  getLivingWhisper,
  isPartnerRecentlyActive,
  type UpcomingEventHint,
} from '@/utils/greeting';

const CONNECT_ROUTE = '/(tabs)/connect' as unknown as Href;
const MEETUP_ROUTE = '/meetup' as unknown as Href;
const NOTIFICATIONS_ROUTE = '/notifications' as unknown as Href;
const NOTIF_LAST_SEEN_KEY = (uid: string) => `nearus.notifications.last-seen.${uid}`;
const HERO_PHOTO_KEY = (uid: string) => `nearus.home.partner-photo.${uid}`;
const HERO_ADJUST_KEY = (uid: string) => `nearus.home.partner-photo-adjust.${uid}`;
const HERO_NAT_KEY = (uid: string) => `nearus.home.partner-photo-nat.${uid}`;

const QUICK_ORBS: {
  type: Exclude<HeartbeatType, 'custom'>;
  label: string;
  tint: string;
  ring: string;
}[] = [
    { type: 'thinking_of_you', label: 'Thinking\nof you', tint: colors.accent, ring: 'rgba(45, 212, 191, 0.34)' },
    { type: 'hug', label: 'Hug', tint: '#DCE6E2', ring: colors.border },
    { type: 'kiss', label: 'Kiss', tint: '#DCE6E2', ring: colors.border },
    { type: 'missing_you', label: 'Miss you', tint: '#DCE6E2', ring: colors.border },
    { type: 'good_morning', label: 'Morning', tint: '#DCE6E2', ring: colors.border },
    { type: 'good_night', label: 'Night', tint: '#DCE6E2', ring: colors.border },
  ];

function formatOrbitDistance(km: number): string {
  if (km < 0.01) return '< 10 m';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** Whisper-thin native-driver rotating arc around an affection orb while sending. */
function OrbProgressRing({ size }: { size: number }) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);

  const r = size / 2 - 1;
  const circ = 2 * Math.PI * r;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
      ]}
    >
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.accent}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeDasharray={`${circ * 0.28} ${circ * 0.72}`}
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}

export default function HomeScreen() {
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const [userId, setUserId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [myAvatarPath, setMyAvatarPath] = useState<string | null>(null);
  const [pairingRow, setPairingRow] = useState<Pairing | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState<string | null>(null);
  const [partnerAvatarUrl, setPartnerAvatarUrl] = useState<string | null>(null);
  const [localPartnerPhoto, setLocalPartnerPhoto] = useState<string | null>(null);
  const [heroAdjust, setHeroAdjust] = useState<HeroPhotoAdjust>(DEFAULT_HERO_ADJUST);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [heroBox, setHeroBox] = useState<{ w: number; h: number }>({ w: width, h: 320 });
  const [photoNat, setPhotoNat] = useState<{ w: number; h: number } | null>(null);
  const [heartbeats, setHeartbeats] = useState<HeartbeatEvent[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const [photoCount, setPhotoCount] = useState(0);
  const [nextUpcomingEvent, setNextUpcomingEvent] = useState<UpcomingEventHint | null>(null);
  const [memoryThumbs, setMemoryThumbs] = useState<string[]>([]);
  const [distKm, setDistKm] = useState<number | null>(null);
  const [partnerLastSeen, setPartnerLastSeen] = useState<string | null>(null);
  const [notifLastSeenAt, setNotifLastSeenAt] = useState<string | null>(null);
  const [meetupState, setMeetupState] = useState<MeetupState>(defaultMeetupState);
  const [refreshing, setRefreshing] = useState(false);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [partnerProtectOn, setPartnerProtectOn] = useState(false);
  const [accountLoaded, setAccountLoaded] = useState(false);
  const [sendingType, setSendingType] = useState<string | null>(null);
  const [sentType, setSentType] = useState<string | null>(null);
  const [failedType, setFailedType] = useState<string | null>(null);
  const [momentOpen, setMomentOpen] = useState(false);
  const [customNote, setCustomNote] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'ok' | 'warn' | 'sending'>('ok');
  const [clockTick, setClockTick] = useState(() => Date.now());

  const sosFill = useRef(new Animated.Value(0)).current;
  const sosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const sosTriggeredRef = useRef(false);
  const sosActivatingRef = useRef(false);
  const locSyncRef = useRef(false);
  const didMountRef = useRef(false);
  const partnerAvatarPathRef = useRef<string | null>(null);
  const partnerAvatarUrlRef = useRef<string | null>(null);
  partnerAvatarUrlRef.current = partnerAvatarUrl;
  const cacheRef = useRef<CachedAccountState | null>(null);
  const heroLoadedRef = useRef(false);
  const heroLoadWaiterRef = useRef<(() => void) | null>(null);
  const [sosHolding, setSosHolding] = useState(false);

  const applyLocationPoints = useCallback((uid: string, pId: string, locPoints: LocationUpdate[]) => {
    const mine = locPoints.find((p) => p.user_id === uid);
    const other = locPoints.find((p) => p.user_id === pId);
    const computedDist = mine && other ? distanceKm(mine.latitude, mine.longitude, other.latitude, other.longitude) : null;
    const lastSeen = other?.updated_at ?? null;
    setDistKm(computedDist);
    setPartnerLastSeen(lastSeen);
    if (cacheRef.current) {
      const nextCache: CachedAccountState = {
        ...cacheRef.current,
        distanceKm: computedDist,
        partnerLastSeen: lastSeen,
        updatedAt: new Date().toISOString(),
      };
      cacheRef.current = nextCache;
      void writeCachedAccount(nextCache);
    }
    return { mine, other, computedDist, lastSeen };
  }, []);

  const syncForegroundLocationIfAllowed = useCallback(async (uid: string, pId: string) => {
    if (locSyncRef.current) return;
    locSyncRef.current = true;
    try {
      const [perm, sharing] = await Promise.all([
        Location.getForegroundPermissionsAsync().catch(() => null),
        loadSharingPreferences(uid).catch(() => null),
      ]);
      if (perm?.status !== 'granted' || !sharing?.location_enabled) return;
      await publishCurrentLocation().catch(() => undefined);
      const updatedPoints = await loadSharedLocations(uid, pId).catch(() => null);
      if (updatedPoints) applyLocationPoints(uid, pId, updatedPoints);
    } finally {
      locSyncRef.current = false;
    }
  }, [applyLocationPoints]);

  const coupleId = pairingRow?.id ?? null;
  const pairedSince = pairingRow?.created_at ?? null;
  const firstName = name.trim().split(' ')[0] || 'there';
  // Mutual concept: her real profile picture shows behind your greeting;
  // your real profile picture shows behind hers. Local fallback is used only if she hasn't set one.
  const partnerPhoto = partnerAvatarUrl ?? localPartnerPhoto;

  const hydrate = useCallback(async () => {
    const cached = await readCachedAccount();
    if (!cached) return;
    setUserId(cached.userId);
    setName(cached.displayName);
    setMyAvatarPath(cached.avatarPath);
    setPairingRow(cached.pairing);
    setPartnerId(cached.partnerId);
    setPartnerName(cached.partnerName);
    setPartnerAvatarUrl(cached.partnerAvatarUrl);
    setHeartbeats(cached.heartbeats);
    setMemoryCount(cached.memoryCount);
    setMemoryThumbs(cached.memoryThumbs);
    setDistKm(cached.distanceKm);
    setPartnerLastSeen(cached.partnerLastSeen);
    cacheRef.current = cached;
    setAccountLoaded(true);
    try {
      const [savedHero, savedAdj, savedNat, savedSeen] = await Promise.all([
        AsyncStorage.getItem(HERO_PHOTO_KEY(cached.userId)),
        AsyncStorage.getItem(HERO_ADJUST_KEY(cached.userId)),
        AsyncStorage.getItem(HERO_NAT_KEY(cached.userId)),
        AsyncStorage.getItem(NOTIF_LAST_SEEN_KEY(cached.userId)),
      ]);
      if (savedHero) setLocalPartnerPhoto(savedHero);
      if (savedSeen) setNotifLastSeenAt(savedSeen);
      if (savedAdj) {
        const parsed = JSON.parse(savedAdj) as Partial<HeroPhotoAdjust>;
        if (typeof parsed.zoom === 'number' && typeof parsed.panX === 'number' && typeof parsed.panY === 'number') {
          setHeroAdjust({ zoom: parsed.zoom, panX: parsed.panX, panY: parsed.panY });
        }
      }
      if (savedNat) {
        const parsedNat = JSON.parse(savedNat) as Partial<{ w: number; h: number }>;
        if (typeof parsedNat.w === 'number' && parsedNat.w > 0 && typeof parsedNat.h === 'number' && parsedNat.h > 0) {
          setPhotoNat({ w: parsedNat.w, h: parsedNat.h });
        }
      }
      if (cached.pairing?.id) {
        const localMeet = await loadMeetupState(cached.pairing.id);
        setMeetupState(localMeet);
      }
    } catch {
      // Ignore storage read issue.
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!supabase) { setRefreshing(false); return; }
    try {
      const user = await resolveConnectedUser();
      if (!user) { setRefreshing(false); return; }

      // Fetch profile and pairing in parallel (saves a full sequential round-trip on every refresh).
      const cachedPair = cacheRef.current?.pairing;
      const cachedCoupleId = cachedPair?.id ?? null;
      const cachedPartnerId = cacheRef.current?.partnerId ?? null;

      const [profile, currentPairing, earlyHb, earlyLoc, earlyMem, earlyProtect, earlyMeetup] = await Promise.all([
        loadOrCreateProfile(user),
        loadPairing(user.id).catch(() => null),
        cachedCoupleId ? loadRecentHeartbeats(cachedCoupleId).catch(() => null) : Promise.resolve(null),
        cachedCoupleId && cachedPartnerId ? loadSharedLocations(user.id, cachedPartnerId).catch(() => null) : Promise.resolve(null),
        cachedCoupleId ? loadMemories(cachedCoupleId).catch(() => null) : Promise.resolve(null),
        cachedCoupleId ? fetchPartnerProtectStatus() : Promise.resolve(null),
        cachedCoupleId ? loadMeetupState(cachedCoupleId).catch(() => null) : Promise.resolve(null),
      ]);
      const pId = currentPairing
        ? (currentPairing.pairing.user_one === user.id ? currentPairing.pairing.user_two : currentPairing.pairing.user_one)
        : null;
      const samePair = Boolean(currentPairing && currentPairing.pairing.id === cachedCoupleId && pId === cachedPartnerId);

      const [myAv, pAv, recent, locPoints, memRows, partnerDiscreet, meetState] = await Promise.all([
        getAvatarUrl(profile.avatar_url),
        getAvatarUrl(currentPairing?.partner.avatar_url),
        samePair && earlyHb !== null
          ? Promise.resolve(earlyHb)
          : currentPairing ? loadRecentHeartbeats(currentPairing.pairing.id).catch(() => []) : Promise.resolve([]),
        samePair && earlyLoc !== null
          ? Promise.resolve(earlyLoc)
          : currentPairing && pId ? loadSharedLocations(user.id, pId).catch(() => []) : Promise.resolve([]),
        samePair && earlyMem !== null
          ? Promise.resolve(earlyMem)
          : currentPairing ? loadMemories(currentPairing.pairing.id).catch(() => []) : Promise.resolve([]),
        samePair && earlyProtect !== null
          ? Promise.resolve(earlyProtect)
          : currentPairing ? fetchPartnerProtectStatus() : Promise.resolve(false),
        samePair && earlyMeetup !== null
          ? Promise.resolve(earlyMeetup)
          : currentPairing ? loadMeetupState(currentPairing.pairing.id).catch(() => null) : Promise.resolve(null),
      ]);

      const mine = locPoints.find((p) => p.user_id === user.id);
      const other = locPoints.find((p) => p.user_id === pId);
      const computedDist = mine && other ? distanceKm(mine.latitude, mine.longitude, other.latitude, other.longitude) : null;
      const lastSeen = other?.updated_at ?? null;

      const mediaItems = memRows.filter((m) => m.media_path).slice(0, 3);
      const totalPhotos = memRows.filter((m) => Boolean(m.media_path)).length;
      const upcoming = memRows
        .filter((m) => !m.media_path && m.caption && m.memory_date)
        .map((m) => ({
          title: m.caption!.trim(),
          days: daysUntilNextAnniversary(m.memory_date!),
        }))
        .filter((e): e is UpcomingEventHint => typeof e.days === 'number' && Number.isFinite(e.days) && e.days >= 0)
        .sort((a, b) => a.days - b.days)[0] ?? null;
      const settledThumbs = await Promise.allSettled(mediaItems.map((m) => getMemoryUrl(m.media_path!)));
      const thumbs = settledThumbs
        .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
        .map((r) => r.value);

      setUserId(user.id);
      setName(profile.display_name);
      setMyAvatarPath(profile.avatar_url);
      setPairingRow(currentPairing?.pairing ?? null);
      setPartnerId(pId);
      setPartnerName(currentPairing?.partner.display_name ?? null);
      const nextPartnerPath = currentPairing?.partner.avatar_url ?? null;
      if (
        !partnerAvatarUrlRef.current ||
        !nextPartnerPath ||
        partnerAvatarPathRef.current !== nextPartnerPath
      ) {
        partnerAvatarPathRef.current = nextPartnerPath;
        setPartnerAvatarUrl(pAv);
      }
      setHeartbeats(recent);
      setMemoryCount(memRows.length);
      setPhotoCount(totalPhotos);
      setNextUpcomingEvent(upcoming);
      setMemoryThumbs(thumbs);
      setDistKm(computedDist);
      setPartnerLastSeen(lastSeen);
      setPartnerProtectOn(partnerDiscreet);
      if (meetState) setMeetupState(meetState);
      setOfflineSaved(false);
      setAccountLoaded(true);

      const savedHero = await AsyncStorage.getItem(HERO_PHOTO_KEY(user.id)).catch(() => null);
      if (savedHero) setLocalPartnerPhoto(savedHero);

      const nextCache: CachedAccountState = {
        userId: user.id,
        email: user.email ?? null,
        displayName: profile.display_name,
        avatarPath: profile.avatar_url,
        avatarUrl: myAv,
        pairing: currentPairing?.pairing ?? null,
        partnerId: pId,
        partnerName: currentPairing?.partner.display_name ?? null,
        partnerAvatarUrl: pAv,
        heartbeats: recent,
        memoryCount: memRows.length,
        memoryThumbs: thumbs,
        distanceKm: computedDist,
        partnerLastSeen: lastSeen,
        updatedAt: new Date().toISOString(),
      };
      cacheRef.current = nextCache;
      await writeCachedAccount(nextCache);

      if (currentPairing && pId) {
        void syncForegroundLocationIfAllowed(user.id, pId);
      }
    } catch {
      setOfflineSaved(true);
    } finally {
      setRefreshing(false);
    }
  }, [syncForegroundLocationIfAllowed]);

  useEffect(() => {
    void (async () => {
      await hydrate();
      // Wait for full Home data (profile, pairing, heartbeats, memories, locations, last met)
      // AND the hero greeting photo to finish painting underneath the preloader.
      await Promise.race([
        refresh(),
        new Promise<void>((resolve) => { setTimeout(resolve, 4800); }),
      ]);
      const hasPhoto = Boolean(partnerAvatarUrlRef.current || localPartnerPhoto);
      if (hasPhoto && !heroLoadedRef.current) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            heroLoadWaiterRef.current = null;
            resolve();
          }, 1800);
          heroLoadWaiterRef.current = () => {
            clearTimeout(timer);
            heroLoadWaiterRef.current = null;
            resolve();
          };
        });
      }
      requestAnimationFrame(() => markBootReady());
      didMountRef.current = true;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrate, refresh]);

  useEffect(() => {
    return () => {
      if (sosTimerRef.current) { clearTimeout(sosTimerRef.current); sosTimerRef.current = null; }
      if (toastTimerRef.current) { clearTimeout(toastTimerRef.current); toastTimerRef.current = null; }
      if (sentTimerRef.current) { clearTimeout(sentTimerRef.current); sentTimerRef.current = null; }
    };
  }, []);

  const showToast = useCallback((text: string, sticky = false, tone: 'ok' | 'warn' | 'sending' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastTone(tone);
    setToastText(text);
    Animated.timing(toastOpacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    if (!sticky) {
      toastTimerRef.current = setTimeout(() => {
        Animated.timing(toastOpacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
          if (finished) setToastText(null);
        });
      }, 2400);
    }
  }, [toastOpacity]);

  const hideToast = useCallback(() => {
    if (toastTimerRef.current) { clearTimeout(toastTimerRef.current); toastTimerRef.current = null; }
    Animated.timing(toastOpacity, { toValue: 0, duration: 160, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setToastText(null);
    });
  }, [toastOpacity]);

  useFocusEffect(
    useCallback(() => {
      if (userId) {
        void AsyncStorage.getItem(NOTIF_LAST_SEEN_KEY(userId))
          .then((v) => { if (v) setNotifLastSeenAt(v); })
          .catch(() => undefined);
      }
      if (!didMountRef.current || !userId || !partnerId) return;
      void loadSharedLocations(userId, partnerId)
        .then((pts) => applyLocationPoints(userId, partnerId, pts))
        .catch(() => undefined);
      if (coupleId) {
        void loadMeetupState(coupleId).then(setMeetupState).catch(() => undefined);
        void loadRecentHeartbeats(coupleId).then(setHeartbeats).catch(() => undefined);
        void fetchPartnerProtectStatus().then(setPartnerProtectOn).catch(() => undefined);
        if (partnerId && supabase) {
          void supabase
            .from('profiles')
            .select('display_name,avatar_url')
            .eq('id', partnerId)
            .maybeSingle()
            .then(async ({ data }) => {
              if (!data) return;
              setPartnerName(data.display_name);
              const nextPath = data.avatar_url ?? null;
              // Skip re-setting the same photo URL on tab focus so Android Fresco never flashes/reloads it.
              if (partnerAvatarPathRef.current === nextPath && partnerAvatarUrlRef.current) {
                return;
              }
              const nextAv = await getAvatarUrl(nextPath).catch(() => null);
              partnerAvatarPathRef.current = nextPath;
              setPartnerAvatarUrl(nextAv);
              if (cacheRef.current) {
                const updated: CachedAccountState = {
                  ...cacheRef.current,
                  partnerName: data.display_name,
                  partnerAvatarUrl: nextAv,
                  updatedAt: new Date().toISOString(),
                };
                cacheRef.current = updated;
                void writeCachedAccount(updated);
              }
            });
        }
        void loadMemories(coupleId)
          .then(async (memRows) => {
            setMemoryCount(memRows.length);
            const mediaItems = memRows.filter((m) => m.media_path).slice(0, 3);
            const settled = await Promise.allSettled(mediaItems.map((m) => getMemoryUrl(m.media_path!)));
            const thumbs = settled
              .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
              .map((r) => r.value);
            setMemoryThumbs(thumbs);
          })
          .catch(() => undefined);
      }
      void syncForegroundLocationIfAllowed(userId, partnerId);
    }, [userId, partnerId, coupleId, applyLocationPoints, syncForegroundLocationIfAllowed]),
  );

  useEffect(() => {
    if (!userId || !partnerId) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void loadSharedLocations(userId, partnerId)
        .then((pts) => applyLocationPoints(userId, partnerId, pts))
        .catch(() => undefined);
      void syncForegroundLocationIfAllowed(userId, partnerId);
    });
    return () => { sub.remove(); };
  }, [userId, partnerId, applyLocationPoints, syncForegroundLocationIfAllowed]);

  useEffect(() => {
    if (typeof invite === 'string' && invite.trim()) router.push(CONNECT_ROUTE);
  }, [invite]);

  useEffect(() => {
    if (!accountLoaded) return;
    if (!partnerName) {
      if (!offlineSaved) void clearNearUsWidget().catch(() => undefined);
      return;
    }
    const last = heartbeats[0];
    const latest = last ? `${last.event_type.replaceAll('_', ' ')} · ${formatRelativeTime(last.created_at)}` : 'A little closer, every day';
    void updateNearUsWidget(partnerName, latest).catch(() => undefined);
    const together = pairedSince ? formatDaysTogether(pairedSince) : '';
    const distLabel = distKm !== null ? (distKm < 1 ? `${Math.round(distKm * 1000)} m apart` : `${distKm.toFixed(1)} km apart`) : '';
    void updateNearUsOrbitWidget(distLabel, partnerLastSeen ? `Updated ${formatRelativeTime(partnerLastSeen)}` : latest, together).catch(() => undefined);
    const metLabel = coupleId
      ? formatLastMetPrecise(meetupState.lastMetAt, pairedSince, meetupState.currentlyTogether, clockTick)
      : 'Pair now';
    const meetCountText = meetupState.meetCount > 0
      ? `${meetupState.meetCount} ${meetupState.meetCount === 1 ? 'meet-up' : 'meet-ups'} together`
      : 'Tap for live QR pass';
    void updateNearUsLastMetWidget(metLabel, meetCountText, meetupState.currentlyTogether).catch(() => undefined);
    void updateNearUsEmergencyWidget('Safety ready · tap anytime').catch(() => undefined);
  }, [accountLoaded, coupleId, partnerName, heartbeats, pairedSince, distKm, partnerLastSeen, offlineSaved, meetupState]);

  useEffect(() => {
    if (!accountLoaded || !userId || offlineSaved) return;
    if (!coupleId) { void unregisterPushDevice().catch(() => undefined); return; }
    void registerPushDevice().catch((err: unknown) => {
      console.warn('Push registration failed:', err instanceof Error ? err.message : err);
    });
  }, [accountLoaded, userId, coupleId, offlineSaved]);

  useEffect(() => {
    if (!userId || !coupleId || offlineSaved) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void registerPushDevice().catch(() => undefined);
      }
    });
    return () => sub.remove();
  }, [userId, coupleId, offlineSaved]);

  // Keep "Last met" relative time fresh every 30s only while foregrounded; snap on resume.
  useEffect(() => {
    const t = setInterval(() => {
      if (AppState.currentState === 'active') setClockTick(Date.now());
    }, 30_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setClockTick(Date.now());
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!coupleId || !supabase) return;
    const refreshMessages = () => loadRecentHeartbeats(coupleId).then(setHeartbeats).catch(() => undefined);
    const ch = supabase
      .channel(uniqueChannelName(`home-hb:${coupleId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'heartbeat_events', filter: `couple_id=eq.${coupleId}` }, () => {
        void refreshMessages();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetups', filter: `couple_id=eq.${coupleId}` }, () => {
        void loadMeetupState(coupleId).then(setMeetupState).catch(() => undefined);
      })
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [coupleId]);

  useEffect(() => {
    if (!userId || !partnerId || !supabase) return;
    const reloadLocations = () => {
      void loadSharedLocations(userId, partnerId)
        .then((pts) => applyLocationPoints(userId, partnerId, pts))
        .catch(() => undefined);
    };
    const ch = supabase
      .channel(uniqueChannelName(`home-loc:${userId}:${partnerId}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'location_updates', filter: `user_id=eq.${partnerId}` }, reloadLocations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'location_updates', filter: `user_id=eq.${userId}` }, reloadLocations)
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [userId, partnerId, applyLocationPoints]);

  useEffect(() => {
    if (!userId || !partnerId || !supabase) return;
    const ch = supabase
      .channel(uniqueChannelName(`home-partner-profile:${partnerId}`))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${partnerId}` }, (payload) => {
        const nextRow = payload.new as { display_name?: string; avatar_url?: string | null };
        if (nextRow.display_name) setPartnerName(nextRow.display_name);
        if ('avatar_url' in nextRow) {
          const nextPath = nextRow.avatar_url ?? null;
          if (partnerAvatarPathRef.current === nextPath && partnerAvatarUrlRef.current) return;
          void getAvatarUrl(nextPath)
            .then((nextAv) => {
              partnerAvatarPathRef.current = nextPath;
              setPartnerAvatarUrl(nextAv);
              if (cacheRef.current) {
                const updated: CachedAccountState = {
                  ...cacheRef.current,
                  partnerName: nextRow.display_name ?? cacheRef.current.partnerName,
                  partnerAvatarUrl: nextAv,
                  updatedAt: new Date().toISOString(),
                };
                cacheRef.current = updated;
                void writeCachedAccount(updated);
              }
            })
            .catch(() => undefined);
        }
      })
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [userId, partnerId]);

  const pickMyProfilePhoto = async () => {
    if (!userId) return;
    tapHaptic();
    if (Platform.OS === 'ios') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Photo permission needed', 'Allow photo access in device settings to update your profile picture.');
        return;
      }
    }
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.85,
        base64: true,
      });
    } catch (pickerError) {
      Alert.alert('Could not open photo picker', pickerError instanceof Error ? pickerError.message : 'Please try again.');
      return;
    }
    if (result.canceled || !result.assets[0]?.uri) return;
    try {
      const nextPath = await uploadProfileAvatar(userId, myAvatarPath, result.assets[0]);
      setMyAvatarPath(nextPath);
      successHaptic();
      showToast(`Updated · ${partnerName ?? 'your partner'} sees this`);
      void refresh();
    } catch (error) {
      Alert.alert('Could not update photo', error instanceof Error ? error.message : 'Please try again.');
    }
  };

  const pickHeroPhoto = async () => {
    if (!userId) return;
    tapHaptic();
    if (Platform.OS === 'ios') {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Photo permission needed', 'Allow photo access in device settings to pick a fallback photo.');
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    const asset = result.assets[0];
    if (asset.width && asset.height) {
      setPhotoNat({ w: asset.width, h: asset.height });
    }
    setLocalPartnerPhoto(asset.uri);
    setHeroAdjust(DEFAULT_HERO_ADJUST);
    await AsyncStorage.multiSet([
      [HERO_PHOTO_KEY(userId), asset.uri],
      [HERO_ADJUST_KEY(userId), JSON.stringify(DEFAULT_HERO_ADJUST)],
    ]).catch(() => undefined);
    successHaptic();
  };

  const saveHeroAdjust = async (next: HeroPhotoAdjust, measuredNat: { w: number; h: number } | null) => {
    setHeroAdjust(next);
    const writes: [string, string][] = [];
    if (userId) writes.push([HERO_ADJUST_KEY(userId), JSON.stringify(next)]);
    if (measuredNat?.w && measuredNat?.h) {
      setPhotoNat(measuredNat);
      if (userId) writes.push([HERO_NAT_KEY(userId), JSON.stringify(measuredNat)]);
    }
    if (writes.length) {
      await AsyncStorage.multiSet(writes).catch(() => undefined);
    }
    successHaptic();
  };

  const handleHeroPhotoMenu = () => {
    if (!partnerPhoto) {
      Alert.alert(
        'Greeting photo',
        partnerName
          ? `Your profile photo shows behind ${partnerName}’s greeting, and theirs shows behind yours.`
          : 'Upload your profile photo so your partner sees it behind their greeting.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Fallback photo', onPress: () => void pickHeroPhoto() },
          { text: 'My profile photo', onPress: () => void pickMyProfilePhoto() },
        ],
      );
      return;
    }
    if (partnerAvatarUrl) {
      Alert.alert(
        `${partnerName ?? 'Partner'}’s profile photo`,
        'Adjust how this photo sits behind your greeting, or update your own profile photo for theirs.',
        [
          { text: 'Adjust view', onPress: () => setAdjustOpen(true) },
          { text: 'Update my photo', onPress: () => void pickMyProfilePhoto() },
          { text: 'Cancel', style: 'cancel' },
        ],
      );
      return;
    }
    Alert.alert(
      'Greeting photo',
      'Adjust framing, change the fallback photo, or update your profile photo for your partner.',
      [
        { text: 'Adjust view', onPress: () => setAdjustOpen(true) },
        { text: 'Update my photo', onPress: () => void pickMyProfilePhoto() },
        { text: 'Change fallback', onPress: () => void pickHeroPhoto() },
        {
          text: 'Reset fallback', style: 'destructive', onPress: () => {
            setLocalPartnerPhoto(null);
            setHeroAdjust(DEFAULT_HERO_ADJUST);
            if (userId) {
              void AsyncStorage.multiRemove([HERO_PHOTO_KEY(userId), HERO_ADJUST_KEY(userId)]).catch(() => undefined);
            }
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  };

  async function sendQuick(type: HeartbeatType, message?: string) {
    if (!coupleId) { router.push(CONNECT_ROUTE); return; }
    const cleanMessage = message?.trim();
    const shortLabel = type === 'custom'
      ? 'Note'
      : (QUICK_ORBS.find((q) => q.type === type)?.label.replace('\n', ' ') ?? 'Moment');

    tapHaptic();
    if (type === 'custom') {
      setSendingNote(true);
    } else {
      setSendingType(type);
      setSentType(null);
      setFailedType(null);
      showToast(`Sending ${shortLabel}…`, true, 'sending');
    }

    try {
      const { delivery } = await sendHeartbeat(type, cleanMessage);
      const verdict = describeHeartbeatDelivery(shortLabel, partnerName, delivery);
      if (verdict.delivered) {
        successHaptic();
      } else {
        errorHaptic();
      }
      if (type === 'custom') {
        setCustomNote('');
        setMomentOpen(false);
      } else {
        setSendingType(null);
        if (verdict.delivered) {
          setSentType(type);
          setFailedType(null);
        } else {
          setSentType(null);
          setFailedType(type);
        }
        if (sentTimerRef.current) clearTimeout(sentTimerRef.current);
        sentTimerRef.current = setTimeout(() => {
          setSentType(null);
          setFailedType(null);
        }, verdict.delivered ? 1400 : 2200);
      }
      showToast(verdict.message, false, verdict.delivered ? 'ok' : 'warn');
      const updated = await loadRecentHeartbeats(coupleId).catch(() => null);
      if (updated) setHeartbeats(updated);
    } catch (error) {
      errorHaptic();
      if (type !== 'custom') {
        setSentType(null);
        setFailedType(type);
        if (sentTimerRef.current) clearTimeout(sentTimerRef.current);
        sentTimerRef.current = setTimeout(() => setFailedType(null), 2200);
      }
      const first = partnerName?.trim().split(' ')[0] || 'partner';
      showToast(`Not sent to ${first} · check connection`, false, 'warn');
      Alert.alert(
        `Could not send to ${first}`,
        error instanceof Error ? error.message : 'Check your internet connection and try again.',
      );
    } finally {
      setSendingType(null);
      setSendingNote(false);
    }
  }

  const triggerDirectSos = useCallback(async () => {
    if (sosActivatingRef.current) return;
    sosActivatingRef.current = true;
    showToast('Activating SOS…', true);
    try {
      const { eventId } = await startEmergency('sos');
      void updateNearUsEmergencyWidget('SOS active · tap to manage').catch(() => undefined);
      // Fire partner push + GPS in parallel without delaying the live Emergency screen transition.
      if (eventId) {
        void dispatchEmergencyNotification(eventId).catch(() => undefined);
      }
      void publishCurrentLocation().catch(() => undefined);
      const first = partnerName?.trim().split(' ')[0] || 'partner';
      showToast(`SOS sent to ${first}`, false);
      router.push(
        (eventId ? `/emergency?pushEventId=${encodeURIComponent(eventId)}` : '/emergency') as unknown as Href,
      );
    } catch (error) {
      hideToast();
      Alert.alert(
        'Could not activate SOS',
        `${error instanceof Error ? error.message : 'Check your connection.'}\n\nOpening Emergency screen so you can call 112 or SMS.`,
      );
      router.push('/emergency');
    } finally {
      sosActivatingRef.current = false;
    }
  }, [partnerName, showToast, hideToast]);

  const startSosHold = () => {
    sosTriggeredRef.current = false;
    setSosHolding(true);
    tapHaptic();
    Animated.timing(sosFill, { toValue: 1, duration: 700, easing: Easing.linear, useNativeDriver: false }).start();
    sosTimerRef.current = setTimeout(() => {
      sosTriggeredRef.current = true;
      setSosHolding(false);
      warningHaptic();
      sosFill.setValue(0);
      void triggerDirectSos();
    }, 700);
  };

  const endSosHold = () => {
    if (sosTimerRef.current) { clearTimeout(sosTimerRef.current); sosTimerRef.current = null; }
    setSosHolding(false);
    sosFill.stopAnimation();
    Animated.timing(sosFill, { toValue: 0, duration: 150, useNativeDriver: false }).start();
    if (!sosTriggeredRef.current) router.push('/emergency');
  };

  const lastMetDays = coupleId ? daysSinceLastMet(meetupState.lastMetAt, pairedSince, clockTick) : null;
  const lastMetLabel = coupleId
    ? formatLastMetPrecise(meetupState.lastMetAt, pairedSince, meetupState.currentlyTogether, clockTick)
    : 'Pair now';
  const distText = distKm !== null ? formatOrbitDistance(distKm) : null;
  const partnerTimeText = partnerLastSeen
    ? new Date(partnerLastSeen).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  const partnerLocStale = partnerLastSeen ? isLocationStale(partnerLastSeen, 15) : false;

  const hasLiveOrbit = !!(partnerName && distText);
  const orbitPrimaryLabel = hasLiveOrbit ? distText! : 'Orbit';
  const orbitSecondaryLabel = hasLiveOrbit
    ? partnerLastSeen
      ? partnerLocStale
        ? `Seen · ${formatRelativeTime(partnerLastSeen)}`
        : `Last seen · ${partnerTimeText}`
      : 'Live distance'
    : partnerName
      ? 'Tap to share Orbit'
      : 'Not paired';
  const hasUnreadFromPartner = !!(
    heartbeats[0] &&
    partnerId &&
    heartbeats[0].sender_id === partnerId &&
    (!notifLastSeenAt || new Date(heartbeats[0].created_at).getTime() > new Date(notifLastSeenAt).getTime())
  );
  const orbSize = Math.min(Math.floor((width - 40 - 5 * 8) / 6), 50);

  const topSafePad = Math.max(insets.top + 8, 16);
  // Keep hero frame near-square (~1.08:1) across phone widths so 1:1 profile photos fit cleanly without heavy cropping.
  const heroMinHeight = Math.max(352, Math.min(410, Math.round(width * 0.92)));
  // Top-anchored cover geometry: fills edge-to-edge starting from the TOP of the original photo.
  const topAnchoredStyle = computeHeroImageStyle(photoNat, heroBox, heroAdjust);

  const greetingVeil = getGreetingVeil(new Date().getHours());
  const livingWhisper = getLivingWhisper({
    userId,
    partnerName,
    partnerId,
    latestHeartbeat: heartbeats[0] ?? null,
    recentHeartbeats: heartbeats,
    distKm,
    currentlyTogether: meetupState.currentlyTogether,
    lastMetDays,
    pairedSince,
    partnerLastSeen,
    partnerProtectOn,
    photoCount,
    nextUpcomingEvent,
  });
  const partnerActive = isPartnerRecentlyActive(
    partnerId,
    heartbeats[0] ?? null,
    partnerLastSeen,
  );

  // #6: Minimal greeting fade + lift on mount & calm teal pulse only when partner is recently active.
  const heroFade = useRef(new Animated.Value(0)).current;
  const heroLift = useRef(new Animated.Value(6)).current;
  const dotPulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(heroFade, {
        toValue: 1,
        duration: 340,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(heroLift, {
        toValue: 0,
        duration: 340,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [heroFade, heroLift]);

  useEffect(() => {
    if (!partnerActive) {
      dotPulse.stopAnimation();
      dotPulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(dotPulse, {
          toValue: 1.55,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(dotPulse, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [partnerActive, dotPulse]);

  // Compare base path without signed `?token=...` query so refreshes of the SAME photo
  // never wipe `photoNat` or snap your saved zoom/pan adjustment.
  const partnerPhotoIdentity = partnerPhoto ? partnerPhoto.split('?')[0] : null;
  const lastPhotoIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastPhotoIdRef.current !== null && lastPhotoIdRef.current !== partnerPhotoIdentity) {
      setPhotoNat(null);
    }
    lastPhotoIdRef.current = partnerPhotoIdentity;
  }, [partnerPhotoIdentity]);

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingTop: 0, paddingBottom: Math.max(insets.bottom + 8, 14) + 84 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* 1 + 2 + 3. Full-Bleed Hero extending to VERY top edge (behind status bar + header + greeting) */}
        <View
          style={[styles.heroFull, { paddingTop: topSafePad, minHeight: heroMinHeight }]}
          onLayout={(e) => {
            const { width: lw, height: lh } = e.nativeEvent.layout;
            if (lw > 0 && lh > 0) {
              setHeroBox((prev) =>
                Math.abs(prev.w - lw) > 1 || Math.abs(prev.h - lh) > 1
                  ? { w: lw, h: lh }
                  : prev,
              );
            }
          }}
        >
          {partnerPhoto ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change greeting photo"
              onPress={handleHeroPhotoMenu}
              style={StyleSheet.absoluteFill}
            >
              <Image
                source={{ uri: partnerPhoto }}
                style={topAnchoredStyle}
                resizeMode="cover"
                fadeDuration={0}
                onLoad={(e) => {
                  const src = e.nativeEvent.source;
                  if (src?.width && src?.height) {
                    const nextNat = { w: src.width, h: src.height };
                    setPhotoNat(nextNat);
                    if (userId) {
                      void AsyncStorage.setItem(HERO_NAT_KEY(userId), JSON.stringify(nextNat)).catch(() => undefined);
                    }
                  }
                }}
                onLoadEnd={() => {
                  heroLoadedRef.current = true;
                  heroLoadWaiterRef.current?.();
                }}
                onError={() => {
                  heroLoadedRef.current = true;
                  heroLoadWaiterRef.current?.();
                  // If a cached signed URL expired (>1h), drop it so fallback or refresh takes over cleanly.
                  if (partnerAvatarUrl && partnerPhoto === partnerAvatarUrl) {
                    partnerAvatarPathRef.current = null;
                    setPartnerAvatarUrl(null);
                  }
                }}
              />
              <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
                <Defs>
                  <LinearGradient id="heroLeftFade" x1="0%" y1="50%" x2="72%" y2="50%">
                    <Stop offset="0%" stopColor={greetingVeil.leftColor} stopOpacity="0.92" />
                    <Stop offset="40%" stopColor={greetingVeil.leftColor} stopOpacity="0.62" />
                    <Stop offset="76%" stopColor={greetingVeil.leftColor} stopOpacity="0.14" />
                    <Stop offset="100%" stopColor={greetingVeil.leftColor} stopOpacity="0" />
                  </LinearGradient>
                  <LinearGradient id="heroTopFade" x1="50%" y1="0%" x2="50%" y2="30%">
                    <Stop offset="0%" stopColor={greetingVeil.topColor} stopOpacity="0.58" />
                    <Stop offset="65%" stopColor={greetingVeil.topColor} stopOpacity="0.20" />
                    <Stop offset="100%" stopColor={greetingVeil.topColor} stopOpacity="0" />
                  </LinearGradient>
                  <LinearGradient id="heroBottomFade" x1="50%" y1="56%" x2="50%" y2="100%">
                    <Stop offset="0%" stopColor={greetingVeil.bottomStart} stopOpacity="0" />
                    <Stop offset="68%" stopColor={greetingVeil.bottomStart} stopOpacity="0.72" />
                    <Stop offset="100%" stopColor={greetingVeil.bottomEnd} stopOpacity="1" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroLeftFade)" />
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroTopFade)" />
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroBottomFade)" />
              </Svg>
            </Pressable>
          ) : null}

          {/* 1. Minimal Brand Header overlaid cleanly at top */}
          <View style={styles.topBar}>
            <View style={styles.brandGroup}>
              <NearUsLogo size={28} />
              <Text style={styles.brandText}>NearUs</Text>
            </View>
            <View style={styles.topIcons}>
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel="Notifications"
                onPress={() => router.push(NOTIFICATIONS_ROUTE)}
                style={styles.iconBtn}
              >
                <Ionicons name="notifications-outline" size={19} color={colors.text} />
                {hasUnreadFromPartner ? <View style={styles.notifDot} /> : null}
              </ScalePressable>
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel="Settings"
                onPress={() => router.push('/(tabs)/settings')}
                style={styles.iconBtn}
              >
                <Ionicons name="settings-outline" size={19} color={colors.text} />
              </ScalePressable>
            </View>
          </View>

          {/* Partner Status + Orbit Pill overlaid at top */}
          <View style={styles.statusStrip}>
            <Pressable accessibilityRole="button" onPress={() => router.push(CONNECT_ROUTE)} style={styles.partnerBadge}>
              <View style={styles.avatarWrap}>
                <Avatar
                  uri={partnerPhoto}
                  name={partnerName}
                  size={42}
                  accent={Boolean(partnerName)}
                />
                {partnerActive ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.onlineDotPulse,
                      {
                        opacity: dotPulse.interpolate({ inputRange: [1, 1.55], outputRange: [0.45, 0] }),
                        transform: [{ scale: dotPulse }],
                      },
                    ]}
                  />
                ) : null}
                <View
                  style={[
                    styles.onlineDot,
                    !partnerName && styles.offlineDot,
                    partnerProtectOn && styles.protectDot,
                  ]}
                />
              </View>
              <View style={styles.flex}>
                <Text style={styles.stripName} numberOfLines={1}>{partnerName ?? 'Not paired'}</Text>
                <Text
                  style={[
                    styles.stripStatus,
                    !partnerName && styles.stripStatusMuted,
                    partnerProtectOn && styles.stripStatusProtect,
                  ]}
                >
                  {offlineSaved
                    ? 'Saved offline'
                    : partnerName
                      ? (partnerProtectOn ? 'Protect my love' : 'Connected')
                      : 'Tap to pair'}
                </Text>
              </View>
            </Pressable>

            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel={`Open Orbit. ${orbitPrimaryLabel}. ${orbitSecondaryLabel}`}
              onPress={() => router.push('/(tabs)/orbit')}
              containerStyle={[styles.orbitWrap, { maxWidth: Math.round(width * 0.52) }]}
              style={styles.orbitPill}
            >
              <NavIcon
                name="orbit"
                size={16}
                color={colors.accent}
                active={hasLiveOrbit}
                cutoutColor="#0D1817"
              />
              <View style={styles.orbitTextCol}>
                <Text style={styles.orbitVal} numberOfLines={1}>{orbitPrimaryLabel}</Text>
                <Text style={styles.orbitSub} numberOfLines={1}>{orbitSecondaryLabel}</Text>
              </View>
              <Ionicons name="chevron-forward" size={13} color={colors.textSubtle} />
            </ScalePressable>
          </View>

          {/* Compact, cleanly aligned greeting with sleek dotted name style */}
          <View style={styles.heroBottomRow} pointerEvents="box-none">
            <Animated.View
              style={[
                styles.heroCopy,
                { opacity: heroFade, transform: [{ translateY: heroLift }] },
              ]}
              pointerEvents="none"
            >
              <Text style={styles.heroGreet}>{getTimeGreeting()},</Text>
              <DotMatrixText text={firstName} color={colors.text} dotSize={3.1} maxWidth={Math.min(width * 0.50, 180)} />
              <Text style={styles.heroTagline}>{livingWhisper}</Text>
            </Animated.View>

            {partnerPhoto ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change partner photo"
                onPress={handleHeroPhotoMenu}
                style={styles.heroEditBadge}
                hitSlop={10}
              >
                <Ionicons name="camera-outline" size={15} color={colors.text} />
              </Pressable>
            ) : (
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel="Add partner photo"
                onPress={() => void pickHeroPhoto()}
                style={styles.heroPhotoSlot}
              >
                <Ionicons name="camera-outline" size={14} color={colors.textMuted} />
                <Text style={styles.heroPhotoLabel}>Add photo</Text>
              </ScalePressable>
            )}
          </View>
        </View>

        {/* 4. A little moment (or warm living Pairing Bond banner when unpaired) */}
        {!coupleId && accountLoaded ? (
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Pair with your partner"
            onPress={() => { tapHaptic(); router.push(CONNECT_ROUTE); }}
            style={styles.unpairedBanner}
          >
            <PairingBond mode="idle" compact caption="" />
            <Text style={styles.unpairedTitle}>Waiting for your person</Text>
            <Text style={styles.unpairedSub}>Tap to create a private code or scan their QR</Text>
          </ScalePressable>
        ) : (
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel="Send a little moment"
            onPress={() => {
              tapHaptic();
              if (!coupleId) router.push(CONNECT_ROUTE);
              else setMomentOpen(true);
            }}
            style={styles.momentCard}
          >
            <View style={styles.momentIcon}>
              <Ionicons name="heart" size={18} color={colors.accent} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.rowTitle}>A little moment</Text>
              <Text style={styles.rowSub}>{partnerName ? 'Send a note or gentle love' : 'Pair to start sharing'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textSubtle} />
          </ScalePressable>
        )}

        {/* 5. 6 Quick Affection Circles */}
        <View style={styles.orbRow}>
          {QUICK_ORBS.map((item) => {
            const isSending = sendingType === item.type;
            const isSent = sentType === item.type;
            const dimmed = sendingType !== null && !isSending;
            return (
              <ScalePressable
                key={item.type}
                accessibilityRole="button"
                accessibilityLabel={item.label.replace('\n', ' ')}
                disabled={sendingType !== null}
                onPress={() => void sendQuick(item.type)}
                containerStyle={styles.orbFlex}
                style={[styles.orbItem, dimmed && styles.orbDimmed]}
              >
                <View
                  style={[
                    styles.orbCircle,
                    { width: orbSize, height: orbSize, borderRadius: orbSize / 2, borderColor: item.ring },
                    item.type === 'thinking_of_you' && styles.orbPrimary,
                    isSending && styles.orbSending,
                    isSent && styles.orbSent,
                  ]}
                >
                  {isSending ? <OrbProgressRing size={orbSize} /> : null}
                  {isSent ? (
                    <Ionicons name="checkmark" size={Math.round(orbSize * 0.46)} color={colors.accent} />
                  ) : (
                    <AffectionIcon
                      type={item.type}
                      size={Math.round(orbSize * 0.48)}
                      color={isSending ? colors.accent : item.tint}
                    />
                  )}
                </View>
                <Text
                  style={[styles.orbLabel, (isSending || isSent) && styles.orbLabelActive]}
                  numberOfLines={2}
                >
                  {isSending ? 'Sending…' : isSent ? 'Sent' : item.label}
                </Text>
              </ScalePressable>
            );
          })}
        </View>

        {/* 6. Our Memories */}
        <ScalePressable
          accessibilityRole="button"
          accessibilityLabel="Open Our Memories"
          onPress={() => { tapHaptic(); router.push('/(tabs)/memories'); }}
          style={styles.memoriesCard}
        >
          <View style={styles.memIcon}>
            <Ionicons name="images-outline" size={20} color={colors.accent} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Our Memories</Text>
            <Text style={styles.rowSub}>
              {memoryCount === 1 ? '1 moment together' : `${memoryCount} moments together`}
            </Text>
          </View>
          <View style={styles.fanStack}>
            {[0, 1, 2].map((idx) => {
              const uri = memoryThumbs[idx];
              const rot = idx === 0 ? '-7deg' : idx === 1 ? '0deg' : '7deg';
              return (
                <View
                  key={idx}
                  style={[
                    styles.fanFrame,
                    { left: idx * 20, zIndex: idx === 1 ? 3 : idx === 0 ? 2 : 1, transform: [{ rotate: rot }] },
                  ]}
                >
                  {uri ? (
                    <Image source={{ uri }} style={styles.fanImg} resizeMode="cover" />
                  ) : (
                    <View style={styles.fanEmpty}>
                      <Ionicons name="image-outline" size={12} color={colors.textSubtle} />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </ScalePressable>

        {/* 7. Balanced 50/50 Dual Row: Together + Emergency SOS */}
        <View style={styles.dualRow}>
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel={`Last met ${lastMetLabel}. Tap to open Meet-up.`}
            onPress={() => { tapHaptic(); router.push(MEETUP_ROUTE); }}
            containerStyle={styles.flex}
            style={styles.togetherCard}
          >
            <View style={styles.dualTop}>
              <Ionicons
                name={meetupState.currentlyTogether ? 'heart' : 'calendar-outline'}
                size={15}
                color={meetupState.currentlyTogether ? colors.accent : colors.textMuted}
              />
              <Text style={styles.dualLabel}>Last met</Text>
            </View>
            <Text style={styles.togetherDays} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {lastMetLabel}
            </Text>
          </ScalePressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Emergency SOS. Hold to activate."
            onPressIn={startSosHold}
            onPressOut={endSosHold}
            style={[styles.flex, styles.sosCard]}
          >
            <Animated.View
              style={[
                styles.sosProgress,
                { width: sosFill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) },
              ]}
            />
            <View style={styles.dualTop}>
              <Ionicons name="shield-outline" size={16} color={colors.dangerText} />
              <Text style={styles.sosTitle} numberOfLines={1}>
                {sosHolding ? 'Keep holding…' : 'Emergency SOS'}
              </Text>
            </View>
            <Text style={styles.sosSub} numberOfLines={1}>Hold to send · tap to open</Text>
          </Pressable>
        </View>
      </ModernRefreshScroll>

      {/* Minimal non-blocking confirmation toast */}
      {toastText ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.toastWrap, { bottom: Math.max(insets.bottom + 8, 14) + 78, opacity: toastOpacity }]}
        >
          <View style={[styles.toastPill, toastTone === 'warn' && styles.toastPillWarn]}>
            <Ionicons
              name={toastTone === 'warn' ? 'alert-circle' : toastTone === 'sending' ? 'time-outline' : 'checkmark-circle'}
              size={15}
              color={toastTone === 'warn' ? colors.dangerText : toastTone === 'sending' ? colors.textMuted : colors.accent}
            />
            <Text style={styles.toastText} numberOfLines={2}>{toastText}</Text>
          </View>
        </Animated.View>
      ) : null}

      {/* Minimal Custom Note Modal */}
      <Modal visible={momentOpen} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setMomentOpen(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setMomentOpen(false)} />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>A little moment</Text>
            <Text style={styles.modalSub}>Send a gentle note to {partnerName ?? 'your partner'}.</Text>
            <FocusInput
              value={customNote}
              onChangeText={setCustomNote}
              multiline
              maxLength={240}
              placeholder="Write something sweet…"
              accessibilityLabel="Custom affection message"
              autoFocus
            />
            <View style={styles.noteModalActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                onPress={() => setMomentOpen(false)}
                style={styles.cancelNoteBtn}
              >
                <Text style={styles.cancelNoteBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send note"
                disabled={sendingNote || !customNote.trim()}
                onPress={() => void sendQuick('custom', customNote)}
                style={[
                  styles.sendNoteBtn,
                  (!customNote.trim() || sendingNote) && styles.sendNoteBtnDisabled,
                ]}
              >
                {sendingNote ? (
                  <ActivityIndicator color="#061412" size="small" />
                ) : (
                  <Text
                    style={[
                      styles.sendNoteBtnText,
                      !customNote.trim() && styles.sendNoteBtnTextDisabled,
                    ]}
                  >
                    Send note
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {partnerPhoto ? (
        <HeroPhotoAdjustModal
          visible={adjustOpen}
          uri={partnerPhoto}
          initialAdjust={heroAdjust}
          initialPhotoNat={photoNat}
          previewBox={heroBox}
          greetingText={getTimeGreeting()}
          firstName={firstName}
          onClose={() => setAdjustOpen(false)}
          onSave={(next, measuredNat) => void saveHeroAdjust(next, measuredNat)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  flex: { flex: 1 },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 19,
    fontWeight: '600',
    letterSpacing: -0.3,
  },
  topIcons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(13, 24, 23, 0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifDot: {
    position: 'absolute',
    top: 10,
    right: 11,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.danger,
  },

  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  partnerBadge: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatarWrap: { position: 'relative' },
  stripAvatar: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, borderColor: colors.borderStrong },
  stripAvatarFallback: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineDotPulse: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.accent,
  },
  onlineDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.background,
  },
  offlineDot: { backgroundColor: colors.textSubtle },
  protectDot: { backgroundColor: '#F59E0B' },
  stripName: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 15, fontWeight: '600' },
  stripStatus: { fontFamily: fontFamily.regular, color: colors.accent, fontSize: 12, marginTop: 1 },
  stripStatusMuted: { color: colors.textSubtle },
  stripStatusProtect: { color: '#F59E0B' },

  orbitWrap: { flexShrink: 0 },
  orbitPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 44,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 7,
    borderRadius: 22,
    backgroundColor: 'rgba(13, 24, 23, 0.76)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  orbitTextCol: { flexShrink: 1 },
  orbitVal: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 13.5, fontWeight: '600', letterSpacing: -0.2 },
  orbitSub: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 10.5, marginTop: 0.5 },

  heroFull: {
    marginHorizontal: -20,
    paddingHorizontal: 20,
    paddingBottom: 34,
    minHeight: 348,
    justifyContent: 'space-between',
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.background,
  },
  heroBgImage: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  heroBottomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 72,
    gap: 12,
  },
  heroCopy: { flex: 1, alignItems: 'flex-start', gap: 1 },
  heroGreet: { fontFamily: fontFamily.regular, color: '#B7C9C4', fontSize: 14, letterSpacing: 0.1 },
  heroTagline: {
    fontFamily: fontFamily.regular,
    color: '#9CB2AC',
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 3,
  },
  heroEditBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(9, 16, 15, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroPhotoSlot: {
    flexDirection: 'row',
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    backgroundColor: 'rgba(9, 16, 15, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 4,
    overflow: 'hidden',
  },
  heroPhotoLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '500',
  },

  momentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    marginTop: -24,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(16, 28, 26, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  unpairedBanner: {
    marginTop: -24,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(14, 24, 22, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    gap: 4,
    overflow: 'hidden',
  },
  unpairedTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 15.5,
    fontWeight: '600',
    marginTop: 2,
  },
  unpairedSub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    textAlign: 'center',
  },
  momentIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 15, fontWeight: '600' },
  rowSub: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12.5, marginTop: 1 },

  orbRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingVertical: 4 },
  orbFlex: { flex: 1 },
  orbItem: { alignItems: 'center', gap: 6 },
  orbCircle: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbPrimary: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  orbSending: { backgroundColor: 'rgba(45, 212, 191, 0.14)', borderColor: 'rgba(45, 212, 191, 0.18)', transform: [{ scale: 0.94 }] },
  orbSent: { backgroundColor: 'rgba(45, 212, 191, 0.18)', borderColor: 'rgba(45, 212, 191, 0.65)' },
  orbFailed: { backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder },
  orbDimmed: { opacity: 0.48 },
  orbLabelActive: { color: colors.accent },
  orbLabelFailed: { color: colors.dangerText },
  orbLabel: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 10.5,
    lineHeight: 13.5,
    textAlign: 'center',
  },

  memoriesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 74,
    paddingLeft: 14,
    paddingRight: 14,
    paddingVertical: 12,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  memIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fanStack: { width: 82, height: 46, position: 'relative' },
  fanFrame: {
    position: 'absolute',
    top: 3,
    width: 40,
    height: 40,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
  },
  fanImg: { width: '100%', height: '100%' },
  fanEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  dualRow: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.gap },
  togetherCard: {
    minHeight: 82,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'space-between',
    gap: 8,
  },
  dualTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dualLabel: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 12 },
  togetherDays: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  sosCard: {
    minHeight: 82,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    justifyContent: 'space-between',
    gap: 8,
    overflow: 'hidden',
  },
  sosProgress: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(217, 74, 74, 0.35)',
  },
  sosTitle: { fontFamily: fontFamily.medium, color: colors.dangerText, fontSize: 13.5, fontWeight: '600', flex: 1 },
  sosSub: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 12 },

  modalBackdrop: { flex: 1, backgroundColor: colors.scrim, justifyContent: 'center', paddingHorizontal: 20 },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: spacing.xl,
    gap: spacing.gap,
  },
  modalTitle: { fontFamily: fontFamily.bold, color: colors.text, fontSize: 20, fontWeight: '700' },
  modalSub: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 14 },
  noteModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  cancelNoteBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cancelNoteBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  sendNoteBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  sendNoteBtnDisabled: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
  },
  sendNoteBtnText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 15,
    fontWeight: '600',
  },
  sendNoteBtnTextDisabled: {
    color: '#B6D6CF',
  },

  toastWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 55,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    maxWidth: '96%',
    backgroundColor: 'rgba(12, 22, 20, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.32)',
  },
  toastPillWarn: {
    backgroundColor: 'rgba(28, 12, 13, 0.96)',
    borderColor: colors.dangerBorder,
  },
  toastText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12.5,
    fontWeight: '500',
  },
});
