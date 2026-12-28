import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Switch, Text, View } from 'react-native';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { loadPairing, sendHeartbeat } from '@/services/pairing';
import { dispatchLocationRequest } from '@/services/notifications';
import { getAvatarUrl } from '@/services/profile';
import {
  defaultSharingPreferences,
  loadSharedLocations,
  loadSharingPreferences,
  normalizeLocationRow,
  publishCoordinates,
  publishCurrentLocation,
  setSharingPreferences,
  type LocationUpdate,
  type SharingPreferences,
} from '@/services/location';
import { isBackgroundLocationRunning, startBackgroundLocationUpdates, stopBackgroundLocationUpdates } from '@/services/backgroundLocation';
import { formatTelemetry } from '@/services/telemetry';
import { logSecurityEvent } from '@/services/security';
import { updateNearUsOrbitWidget } from '@/services/widget';
import { tapHaptic } from '@/services/haptics';
import { ModernRefreshScroll, OrbitSkeleton, ScalePressable, SkeletonBlock } from '@/components/ui/UiBundle';
import { OrbitMapCard } from '@/components/ui/OrbitMapCard';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { colors, fontFamily, radius, spacing } from '@/theme/tokens';
import { compassBearing, distanceKm, formatDaysTogether, formatRelativeTime, isLocationStale } from '@/utils/format';
import { resolveExactPlaceName } from '@/utils/geocode';
import { Alert } from '@/services/alert';

const CONNECT_ROUTE = '/(tabs)/connect' as unknown as Href;
const HERO_PHOTO_KEY = (uid: string) => `nearus.home.partner-photo.${uid}`;
const ORBIT_CACHE_KEY = (uid: string) => `nearus.cache.orbit.${uid}`;

type OrbitSnapshot = {
  coupleId: string | null;
  partnerId: string | null;
  partnerName: string;
  pairedSince: string | null;
  partnerPhoto: string | null;
  preferences: SharingPreferences;
  locations: LocationUpdate[];
};

function mergeLocationRows(prev: LocationUpdate[], incoming: LocationUpdate[]): LocationUpdate[] {
  const byUser = new Map<string, LocationUpdate>();
  for (const row of prev) byUser.set(row.user_id, row);
  for (const row of incoming) {
    const existing = byUser.get(row.user_id);
    if (!existing) {
      byUser.set(row.user_id, row);
      continue;
    }
    const existingTs = Date.parse(existing.updated_at) || 0;
    const incomingTs = Date.parse(row.updated_at) || 0;
    if (incomingTs >= existingTs) {
      byUser.set(row.user_id, {
        ...existing,
        ...row,
        battery_level: row.battery_level ?? existing.battery_level,
        battery_charging: row.battery_charging ?? existing.battery_charging,
        network_type: row.network_type ?? existing.network_type,
        network_connected: row.network_connected ?? existing.network_connected,
      });
    }
  }
  return Array.from(byUser.values());
}

export default function OrbitScreen() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState('your partner');
  const [partnerPhoto, setPartnerPhoto] = useState<string | null>(null);
  const [myPlace, setMyPlace] = useState<string | null>(null);
  const [partnerPlace, setPartnerPlace] = useState<string | null>(null);
  const [pairedSince, setPairedSince] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<SharingPreferences>(defaultSharingPreferences);
  const [locations, setLocations] = useState<LocationUpdate[]>([]);
  const [fgPermission, setFgPermission] = useState<Location.PermissionStatus | null>(null);
  const [bgPermission, setBgPermission] = useState<Location.PermissionStatus | null>(null);
  const [bgServiceActive, setBgServiceActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [requestingLoc, setRequestingLoc] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [mapInteracting, setMapInteracting] = useState(false);
  const [, setClockTick] = useState(0);
  const updatingRef = useRef(false);
  const focusedRef = useRef(false);
  const pendingBgEnableRef = useRef(false);
  const liveChannelRef = useRef<RealtimeChannel | null>(null);

  const broadcastMyLocation = useCallback((point: LocationUpdate) => {
    const ch = liveChannelRef.current;
    if (!ch) return;
    void ch.send({
      type: 'broadcast',
      event: 'location',
      payload: point,
    }).catch(() => undefined);
  }, []);

  // Instant Frame-1 hydration from in-memory + local cache so Orbit never flashes a skeleton on revisit
  useEffect(() => {
    let active = true;
    void (async () => {
      const cached = await readCachedAccount();
      if (!active || !cached) return;
      setUserId(cached.userId);
      setPartnerId(cached.partnerId);
      if (cached.pairing?.id) setCoupleId(cached.pairing.id);
      if (cached.partnerName) setPartnerName(cached.partnerName);
      if (cached.pairing?.created_at) setPairedSince(cached.pairing.created_at);
      if (cached.partnerAvatarUrl) setPartnerPhoto(cached.partnerAvatarUrl);
      try {
        const raw = await AsyncStorage.getItem(ORBIT_CACHE_KEY(cached.userId));
        if (raw && active) {
          const snap = JSON.parse(raw) as Partial<OrbitSnapshot>;
          if (snap.coupleId) setCoupleId(snap.coupleId);
          if (snap.partnerName) setPartnerName(snap.partnerName);
          if (snap.pairedSince) setPairedSince(snap.pairedSince);
          if (snap.partnerPhoto) setPartnerPhoto(snap.partnerPhoto);
          if (snap.preferences) setPreferences({ ...defaultSharingPreferences, ...snap.preferences });
          if (Array.isArray(snap.locations)) setLocations(snap.locations);
        }
      } catch {
        // Ignore cache read error.
      }
      if (active) setLoading(false);
      // Fire an immediate parallel location sync using cached IDs (zero waiting for loadPairing).
      if (cached.userId && cached.partnerId) {
        void loadSharedLocations(cached.userId, cached.partnerId)
          .then((fresh) => {
            if (active && fresh) setLocations((prev) => mergeLocationRows(prev, fresh));
          })
          .catch(() => undefined);
      }
    })();
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); setRefreshing(false); return; }
    try {
      const [user, fg, bg, bgRunning] = await Promise.all([
        resolveConnectedUser(),
        Location.getForegroundPermissionsAsync().catch(() => null),
        Location.getBackgroundPermissionsAsync().catch(() => null),
        isBackgroundLocationRunning(),
      ]);
      if (fg) setFgPermission(fg.status);
      if (bg) setBgPermission(bg.status);
      setBgServiceActive(bgRunning);
      if (!user) return;
      setUserId(user.id);
      const pairing = await loadPairing(user.id);
      if (!pairing) {
        setCoupleId(null);
        setPartnerId(null);
        setPartnerName('your partner');
        setPairedSince(null);
        setPreferences(defaultSharingPreferences);
        setLocations([]);
        return;
      }
      const partner = pairing.pairing.user_one === user.id ? pairing.pairing.user_two : pairing.pairing.user_one;
      setCoupleId(pairing.pairing.id);
      setPartnerId(partner);
      setPartnerName(pairing.partner.display_name);
      setPairedSince(pairing.pairing.created_at);
      const [sharing, points, savedHero, remoteAvatar] = await Promise.all([
        loadSharingPreferences(user.id),
        loadSharedLocations(user.id, partner),
        AsyncStorage.getItem(HERO_PHOTO_KEY(user.id)).catch(() => null),
        getAvatarUrl(pairing.partner.avatar_url).catch(() => null),
      ]);
      setPreferences(sharing);
      setLocations(points);
      setPartnerPhoto(remoteAvatar ?? savedHero);
      const snapshot: OrbitSnapshot = {
        coupleId: pairing.pairing.id,
        partnerId: partner,
        partnerName: pairing.partner.display_name,
        pairedSince: pairing.pairing.created_at,
        partnerPhoto: remoteAvatar ?? savedHero,
        preferences: sharing,
        locations: points,
      };
      void AsyncStorage.setItem(ORBIT_CACHE_KEY(user.id), JSON.stringify(snapshot)).catch(() => undefined);
      if ((!sharing.location_enabled || !sharing.background_location_enabled) && bgRunning) {
        await stopBackgroundLocationUpdates();
        setBgServiceActive(false);
      }
    } catch (error) {
      Alert.alert('Could not load Orbit', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    // Start refreshing immediately — no InteractionManager wait so live pins appear faster.
    void refresh();
    return () => {
      focusedRef.current = false;
    };
  }, [refresh]));

  // Always keep partner live location synced (even when YOUR sharing is paused).
  // Safety poll every 5s while focused & active + instant refresh on resume from background.
  useEffect(() => {
    if (!userId || !partnerId) return;
    let active = true;
    const syncNow = () => {
      if (!active || AppState.currentState !== 'active' || !focusedRef.current) return;
      void loadSharedLocations(userId, partnerId)
        .then((rows) => {
          if (!active) return;
          setLocations((prev) => {
            const now = Date.now();
            const presentIds = new Set(rows.map((r) => r.user_id));
            const filtered = prev.filter(
              (p) => presentIds.has(p.user_id) || p.user_id === userId || now - (Date.parse(p.updated_at) || 0) < 5_000,
            );
            return mergeLocationRows(filtered, rows);
          });
        })
        .catch(() => undefined);
    };

    const pollTimer = setInterval(syncNow, 5_000);
    const clockTimer = setInterval(() => {
      if (AppState.currentState === 'active' && focusedRef.current) {
        setClockTick((t) => t + 1);
      }
    }, 15_000);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncNow();
    });

    return () => {
      active = false;
      clearInterval(pollTimer);
      clearInterval(clockTimer);
      appSub.remove();
    };
  }, [userId, partnerId]);

  // Live high-accuracy GPS watcher: broadcasts peer-to-peer instantly (<50ms) and persists to DB
  // on every 2 m move, filters noisy jumps, and always flushes the latest resting fix.
  useEffect(() => {
    if (!preferences.location_enabled || !userId || !partnerId) return;
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    let lastUploadAt = 0;
    let lastAccepted: { accuracy: number; at: number } | null = null;
    let pendingFix: Location.LocationObject | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const uploadFix = (position: Location.LocationObject) => {
      if (cancelled) return;
      if (updatingRef.current) {
        pendingFix = position;
        return;
      }
      const waitMs = 1500 - (Date.now() - lastUploadAt);
      if (waitMs > 0) {
        pendingFix = position;
        if (!flushTimer) {
          flushTimer = setTimeout(() => {
            flushTimer = null;
            if (pendingFix && !cancelled) {
              const next = pendingFix;
              pendingFix = null;
              uploadFix(next);
            }
          }, waitMs);
        }
        return;
      }
      lastUploadAt = Date.now();
      updatingRef.current = true;
      void publishCoordinates(position)
        .catch(() => undefined)
        .finally(() => {
          updatingRef.current = false;
          if (pendingFix && !cancelled) {
            const next = pendingFix;
            pendingFix = null;
            uploadFix(next);
          }
        });
    };

    const handleFix = (position: Location.LocationObject) => {
      if (cancelled) return;
      const acc = position.coords.accuracy ?? 999;
      const fixAt = position.timestamp || Date.now();
      // Filter noisy indoor cell/Wi-Fi spikes when we already have a recent accurate GPS lock.
      if (
        lastAccepted &&
        acc > 50 &&
        lastAccepted.accuracy <= 25 &&
        fixAt - lastAccepted.at < 60_000
      ) {
        return;
      }
      lastAccepted = { accuracy: acc, at: fixAt };

      const optimistic: LocationUpdate = {
        user_id: userId,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy_meters: position.coords.accuracy ?? null,
        battery_level: null,
        battery_charging: null,
        network_type: null,
        network_connected: null,
        updated_at: new Date(fixAt).toISOString(),
      };
      // Instant local pin update + instant WebSocket broadcast for <50ms partner sync
      setLocations((prev) => mergeLocationRows(prev, [optimistic]));
      broadcastMyLocation(optimistic);
      uploadFix(position);
    };

    const startWatch = async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' || cancelled) return;
        // Push one fast cached fix right away so stationary users still appear live immediately.
        const last = await Location.getLastKnownPositionAsync({
          maxAge: 60_000,
          requiredAccuracy: 100,
        }).catch(() => null);
        if (last && !cancelled) handleFix(last);

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            timeInterval: 1500,
            distanceInterval: 2,
          },
          handleFix,
        );
      } catch {
        // Safety poll above covers devices where watchPosition fails
      }
    };

    void startWatch();

    return () => {
      cancelled = true;
      if (flushTimer) clearTimeout(flushTimer);
      subscription?.remove();
    };
  }, [preferences.location_enabled, userId, partnerId, broadcastMyLocation]);

  // Dual-path Realtime: ultra-fast Broadcast (peer-to-peer <50ms) + Postgres WAL changes backup.
  useEffect(() => {
    if (!supabase || !userId || !partnerId) return;
    const applyRealtimeRow = (payload: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
      if (payload.eventType === 'DELETE') {
        const deletedId = payload.old?.user_id;
        if (typeof deletedId === 'string') {
          setLocations((prev) => prev.filter((p) => p.user_id !== deletedId));
        }
        return;
      }
      const next = normalizeLocationRow(payload.new);
      if (next) {
        setLocations((prev) => mergeLocationRows(prev, [next]));
      } else {
        void loadSharedLocations(userId, partnerId)
          .then((rows) => setLocations((prev) => mergeLocationRows(prev, rows)))
          .catch(() => undefined);
      }
    };

    const channel = supabase
      .channel(uniqueChannelName(`orbit-loc:${userId}:${partnerId}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'location_updates', filter: `user_id=eq.${partnerId}` }, applyRealtimeRow)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'location_updates', filter: `user_id=eq.${userId}` }, applyRealtimeRow)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'permissions', filter: `user_id=eq.${partnerId}` }, () => {
        void loadSharedLocations(userId, partnerId)
          .then((rows) => {
            const presentIds = new Set(rows.map((r) => r.user_id));
            setLocations((prev) => mergeLocationRows(prev.filter((p) => presentIds.has(p.user_id) || p.user_id === userId), rows));
          })
          .catch(() => undefined);
      })
      .subscribe();

    let liveChannel: RealtimeChannel | null = null;
    if (coupleId) {
      liveChannel = supabase
        .channel(`orbit-live:${coupleId}`, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'location' }, ({ payload }) => {
          const next = normalizeLocationRow(payload);
          if (next && next.user_id === partnerId) {
            setLocations((prev) => mergeLocationRows(prev, [next]));
          }
        })
        .subscribe();
      liveChannelRef.current = liveChannel;
    }

    return () => {
      if (liveChannelRef.current === liveChannel) liveChannelRef.current = null;
      void supabase?.removeChannel(channel);
      if (liveChannel) void supabase?.removeChannel(liveChannel);
    };
  }, [userId, partnerId, coupleId]);

  const mine = locations.find((point) => point.user_id === userId);
  const partner = locations.find((point) => point.user_id === partnerId);
  const distance = mine && partner ? distanceKm(mine.latitude, mine.longitude, partner.latitude, partner.longitude) : null;
  const distanceText = distance !== null
    ? (distance < 0.01 ? '< 10 m' : distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toFixed(1)} km`)
    : '';
  const bearing = mine && partner ? compassBearing(mine.latitude, mine.longitude, partner.latitude, partner.longitude) : '';

  useEffect(() => {
    let active = true;
    void resolveExactPlaceName(mine).then((name) => { if (active) setMyPlace(name); });
    return () => { active = false; };
  }, [mine?.latitude?.toFixed(4), mine?.longitude?.toFixed(4)]);

  useEffect(() => {
    let active = true;
    void resolveExactPlaceName(partner).then((name) => { if (active) setPartnerPlace(name); });
    return () => { active = false; };
  }, [partner?.latitude?.toFixed(4), partner?.longitude?.toFixed(4)]);

  useEffect(() => {
    if (!partnerId) return;
    const updatedText = partner ? `Updated ${formatRelativeTime(partner.updated_at)}` : 'Location not shared';
    const togetherText = pairedSince ? formatDaysTogether(pairedSince) : '';
    void updateNearUsOrbitWidget(distanceText ? `${distanceText} apart` : '', updatedText, togetherText).catch(() => undefined);
  }, [partnerId, partner, distanceText, pairedSince]);

  async function toggleSharing(enabled: boolean) {
    if (!userId || !partnerId || busy) return;
    tapHaptic();
    setBusy(true);
    try {
      const next: SharingPreferences = {
        ...preferences,
        location_enabled: enabled,
        background_location_enabled: enabled ? preferences.background_location_enabled : false,
      };
      if (enabled) {
        setLocating(true);
        await setSharingPreferences(next);
        setPreferences(next);
        try {
          await publishCurrentLocation((pos) => {
            const quick: LocationUpdate = {
              user_id: userId,
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy_meters: pos.coords.accuracy ?? null,
              battery_level: null,
              battery_charging: null,
              network_type: null,
              network_connected: null,
              updated_at: new Date(pos.timestamp || Date.now()).toISOString(),
            };
            setLocations((prev) => mergeLocationRows(prev, [quick]));
            broadcastMyLocation(quick);
          });
        } catch (error) {
          const reverted = { ...next, location_enabled: false, background_location_enabled: false };
          await setSharingPreferences(reverted).catch(() => undefined);
          setPreferences(reverted);
          throw error;
        }
      } else {
        await stopBackgroundLocationUpdates();
        setBgServiceActive(false);
        await setSharingPreferences(next);
        setPreferences(next);
        setLocations((current) => current.filter((point) => point.user_id !== userId));
      }
      void logSecurityEvent('location_changed', { enabled });
      await refresh();
    } catch (error) {
      Alert.alert('Could not update sharing', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLocating(false);
      setBusy(false);
    }
  }

  async function finishEnableBackground(currentPrefs: SharingPreferences) {
    const result = await startBackgroundLocationUpdates();
    const next = { ...currentPrefs, background_location_enabled: true };
    await setSharingPreferences(next);
    setPreferences(next);
    setBgServiceActive(result.started);
    setBgPermission(Location.PermissionStatus.GRANTED);
    void logSecurityEvent('background_location_changed', { enabled: true });
    await refresh();
    if (result.expoGoLimited) {
      Alert.alert(
        'Saved for production build',
        'Background sharing is turned on and saved. Live background tracking starts automatically in your installed NearUs APK (Expo Go doesn’t include foreground-service permissions).',
      );
    }
  }

  async function toggleBackground(enabled: boolean) {
    if (!userId || !partnerId || busy) return;
    tapHaptic();
    if (enabled && !preferences.location_enabled) {
      Alert.alert('Turn on location sharing first', 'Enable Orbit location sharing before allowing background updates.');
      return;
    }
    setBusy(true);
    const previous = preferences;
    try {
      if (enabled) {
        const fg = await Location.requestForegroundPermissionsAsync();
        if (fg.status !== 'granted') {
          Alert.alert(
            'Location permission needed',
            'Allow location access while using the app before turning on background sharing.',
          );
          return;
        }
        const bg = await Location.requestBackgroundPermissionsAsync();
        setBgPermission(bg.status);
        if (bg.status !== 'granted') {
          Alert.alert(
            'Allow all the time',
            'In Settings, open Permissions → Location and choose “Allow all the time”. Background sharing will turn on automatically when you return.',
            [
              { text: 'Not now', style: 'cancel' },
              {
                text: 'Open Settings',
                onPress: () => {
                  pendingBgEnableRef.current = true;
                  void Linking.openSettings();
                },
              },
            ],
          );
          return;
        }
        pendingBgEnableRef.current = false;
        await finishEnableBackground(preferences);
      } else {
        pendingBgEnableRef.current = false;
        await stopBackgroundLocationUpdates();
        const next = { ...preferences, background_location_enabled: false };
        await setSharingPreferences(next);
        setPreferences(next);
        setBgServiceActive(false);
        void logSecurityEvent('background_location_changed', { enabled: false });
        await refresh();
      }
    } catch (error) {
      setPreferences(previous);
      Alert.alert('Background sharing not enabled', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  // When the user returns from device Settings after granting "Allow all the time",
  // finish turning on background sharing automatically.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !pendingBgEnableRef.current) return;
      void (async () => {
        const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
        if (bg) setBgPermission(bg.status);
        if (bg?.status !== 'granted') {
          pendingBgEnableRef.current = false;
          return;
        }
        pendingBgEnableRef.current = false;
        if (!userId || !partnerId || !preferences.location_enabled) return;
        setBusy(true);
        try {
          await finishEnableBackground(preferences);
        } catch (error) {
          Alert.alert('Background sharing not enabled', error instanceof Error ? error.message : 'Please try again.');
        } finally {
          setBusy(false);
        }
      })();
    });
    return () => { sub.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, partnerId, preferences]);

  async function updateConsent(patch: Partial<SharingPreferences>) {
    if (busy) return;
    tapHaptic();
    const previous = preferences;
    const next = { ...preferences, ...patch };
    setPreferences(next);
    setBusy(true);
    try {
      await setSharingPreferences(next);
    } catch (error) {
      setPreferences(previous);
      Alert.alert('Could not update permission', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function updateNow() {
    if (busy || !userId) return;
    tapHaptic();
    setBusy(true);
    setLocating(true);
    try {
      await publishCurrentLocation((pos) => {
        const quick: LocationUpdate = {
          user_id: userId,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_meters: pos.coords.accuracy ?? null,
          battery_level: null,
          battery_charging: null,
          network_type: null,
          network_connected: null,
          updated_at: new Date(pos.timestamp || Date.now()).toISOString(),
        };
        setLocations((prev) => mergeLocationRows(prev, [quick]));
        broadcastMyLocation(quick);
      });
      await refresh();
    } catch (error) {
      Alert.alert('Could not update location', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLocating(false);
      setBusy(false);
    }
  }

  const bgEnabledActive =
    preferences.background_location_enabled
    && (bgServiceActive || bgPermission === Location.PermissionStatus.GRANTED);
  const showBgPrompt = preferences.location_enabled && !bgEnabledActive;
  async function handleRequestLocation() {
    if (!coupleId || requestingLoc) return;
    tapHaptic();
    setRequestingLoc(true);
    try {
      const res = await dispatchLocationRequest(coupleId);
      if ((res?.sent ?? 0) > 0) {
        setRequestSent(true);
        setTimeout(() => setRequestSent(false), 3500);
        Alert.alert('Request sent', `Asked ${partnerName} to share their location.`);
      } else {
        Alert.alert(
          'Could not send request',
          res?.suppressed === 'no_registered_devices'
            ? `No active push device registered on ${partnerName}’s phone.`
            : 'Please try again in a moment.',
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (/invalid request/i.test(msg)) {
        // Fallback if Edge Function hasn't been redeployed yet for kind='location_request'.
        try {
          await sendHeartbeat('custom', 'requested to share your location');
          setRequestSent(true);
          setTimeout(() => setRequestSent(false), 3500);
          Alert.alert('Request sent', `Asked ${partnerName} to share their location.`);
          return;
        } catch {
          // fall through to alert
        }
      }
      Alert.alert('Could not send request', msg || 'Please try again.');
    } finally {
      setRequestingLoc(false);
    }
  }

  const statusLabel = bgEnabledActive
    ? 'Background'
    : preferences.location_enabled
      ? 'Live'
      : 'Paused';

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
        scrollEnabled={!mapInteracting}
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Minimal header matching Home's clean visual hierarchy */}
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={styles.title}>Orbit</Text>
            <Text style={styles.subtitle}>Mutual, private, and revocable anytime.</Text>
          </View>
          {partnerId ? (
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel={`Orbit status: ${statusLabel}`}
              disabled={!bgEnabledActive || busy}
              onPress={() => {
                if (!bgEnabledActive) return;
                Alert.alert(
                  'Background sharing is on',
                  'Your location keeps updating while NearUs is minimized. Turn it off anytime.',
                  [
                    { text: 'Keep on', style: 'cancel' },
                    { text: 'Turn off', style: 'destructive', onPress: () => void toggleBackground(false) },
                  ],
                );
              }}
              style={[styles.statusBadge, preferences.location_enabled && styles.statusBadgeLive]}
            >
              <View style={[styles.statusDot, preferences.location_enabled && styles.statusDotLive]} />
              <Text style={[styles.statusText, preferences.location_enabled && styles.statusTextLive]}>
                {statusLabel}
              </Text>
            </ScalePressable>
          ) : null}
        </View>

        {loading ? (
          <OrbitSkeleton />
        ) : !partnerId ? (
          <View style={styles.card}>
            <View style={styles.emptyIcon}>
              <Ionicons name="navigate-outline" size={22} color={colors.accent} />
            </View>
            <Text style={styles.cardTitle}>Pair first</Text>
            <Text style={styles.body}>Orbit unlocks after you pair with someone on Connect.</Text>
            <ScalePressable
              accessibilityRole="button"
              onPress={() => router.push(CONNECT_ROUTE)}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Go to Connect</Text>
            </ScalePressable>
          </View>
        ) : (
          <View style={styles.stack}>
            {/* Real Live Dark Map Card (no animation) */}
            <OrbitMapCard
              mine={mine}
              partner={partner}
              partnerName={partnerName}
              partnerPhoto={partnerPhoto}
              partnerPlace={partnerPlace}
              myPlace={myPlace}
              distanceText={distanceText}
              bearing={bearing}
              loading={locating}
              onMapInteract={setMapInteracting}
            />

            {fgPermission === Location.PermissionStatus.DENIED ? (
              <ScalePressable
                accessibilityRole="button"
                onPress={() => void Linking.openSettings()}
                style={styles.warnBox}
              >
                <Ionicons name="alert-circle-outline" size={16} color={colors.dangerText} />
                <Text style={styles.warnText}>Location access denied. Tap to open Settings.</Text>
              </ScalePressable>
            ) : null}

            {/* Primary controls row */}
            <View style={styles.heroActions}>
              <ScalePressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void toggleSharing(!preferences.location_enabled)}
                containerStyle={styles.flex}
                style={[
                  styles.actionBtn,
                  preferences.location_enabled ? styles.neutralBtn : styles.primaryBtn,
                ]}
              >
                <Ionicons
                  name={preferences.location_enabled ? 'pause-outline' : 'navigate-outline'}
                  size={16}
                  color={preferences.location_enabled ? colors.text : colors.accent}
                />
                <Text
                  numberOfLines={1}
                  style={preferences.location_enabled ? styles.neutralBtnText : styles.primaryBtnText}
                >
                  {locating && !preferences.location_enabled
                    ? 'Locating…'
                    : preferences.location_enabled
                      ? 'Pause sharing'
                      : 'Share location'}
                </Text>
              </ScalePressable>

              {preferences.location_enabled ? (
                <ScalePressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void updateNow()}
                  containerStyle={styles.flex}
                  style={[styles.actionBtn, styles.primaryBtn]}
                >
                  <Ionicons name="locate-outline" size={16} color={colors.accent} />
                  <Text numberOfLines={1} style={styles.primaryBtnText}>
                    {locating ? 'Locating…' : 'Update now'}
                  </Text>
                </ScalePressable>
              ) : null}
            </View>

            {/* Background sharing prompt card — disappears automatically once enabled */}
            {showBgPrompt ? (
              <View style={styles.groupCard}>
                <ConsentRow
                  icon="layers-outline"
                  label="Background sharing"
                  detail={
                    bgPermission === Location.PermissionStatus.DENIED
                      ? 'Needs “Allow all the time” in Settings.'
                      : 'Keep sharing while minimized.'
                  }
                  value={preferences.background_location_enabled}
                  disabled={busy}
                  onValueChange={(value) => void toggleBackground(value)}
                />
              </View>
            ) : null}

            {/* Unified Locations Card */}
            <View style={styles.groupCard}>
              <Text style={styles.sectionTitle}>Locations</Text>
              <LocationRow label="You" point={mine} place={myPlace} locating={locating} />
              <View style={styles.divider} />
              <LocationRow
                label={partnerName}
                point={partner}
                place={partnerPlace}
                actionIcon={requestSent ? 'checkmark' : 'locate-outline'}
                actionBusy={requestingLoc}
                actionSent={requestSent}
                actionLabel={`Request ${partnerName} to share location`}
                onActionPress={() => void handleRequestLocation()}
              />
              {partner ? (
                <>
                  <View style={styles.divider} />
                  <ScalePressable
                    accessibilityRole="button"
                    onPress={() => void Linking.openURL(`https://maps.google.com/?q=${partner.latitude},${partner.longitude}`)}
                    style={styles.mapRow}
                  >
                    <Ionicons name="map-outline" size={17} color={colors.accent} />
                    <Text style={styles.mapRowText}>Open {partnerName} in Maps</Text>
                    <Ionicons name="chevron-forward" size={15} color={colors.textSubtle} />
                  </ScalePressable>
                </>
              ) : null}
            </View>

            {/* Emergency Permissions Card */}
            <View style={styles.groupCard}>
              <View style={styles.groupHead}>
                <Text style={styles.sectionTitle}>Emergency permissions</Text>
                <Text style={styles.sectionSub}>Only active during SOS or check-in. Never turns on sensors silently.</Text>
              </View>
              <ConsentRow
                icon="location-outline"
                label="Emergency location"
                detail="Share your last saved position during SOS."
                value={preferences.emergency_location_enabled}
                disabled={busy}
                onValueChange={(value) => void updateConsent({ emergency_location_enabled: value })}
              />
              <View style={styles.divider} />
              <ConsentRow
                icon="call-outline"
                label="Audio call request"
                detail="Allow audio call requests in emergencies."
                value={preferences.emergency_audio_preference}
                disabled={busy}
                onValueChange={(value) => void updateConsent({ emergency_audio_preference: value })}
              />
              <View style={styles.divider} />
              <ConsentRow
                icon="videocam-outline"
                label="Video call request"
                detail="Allow video call requests in emergencies."
                value={preferences.emergency_video_preference}
                disabled={busy}
                onValueChange={(value) => void updateConsent({ emergency_video_preference: value })}
              />
            </View>
          </View>
        )}
      </ModernRefreshScroll>
    </View>
  );
}

function LocationRow({
  label,
  point,
  place,
  locating = false,
  actionIcon,
  actionBusy = false,
  actionSent = false,
  actionLabel,
  onActionPress,
}: {
  label: string;
  point?: LocationUpdate;
  place?: string | null;
  locating?: boolean;
  actionIcon?: keyof typeof Ionicons.glyphMap;
  actionBusy?: boolean;
  actionSent?: boolean;
  actionLabel?: string;
  onActionPress?: () => void;
}) {
  const stale = point ? isLocationStale(point.updated_at) : false;
  const telemetry = point ? formatTelemetry(point) : '';
  return (
    <View style={styles.locRow}>
      <View style={[styles.locDotWrap, point && !stale && styles.locDotWrapLive]}>
        <View style={[styles.locDot, point && !stale && styles.locDotLive]} />
      </View>
      <View style={styles.flex}>
        <View style={styles.locTop}>
          <Text style={styles.rowLabel} numberOfLines={1}>{label}</Text>
          {locating ? (
            <Text style={styles.locState}>Locating…</Text>
          ) : point ? (
            <Text style={[styles.locState, !stale && styles.locStateLive]}>
              {stale ? 'Stale' : 'Recent'} · {formatRelativeTime(point.updated_at)}
            </Text>
          ) : null}
          {actionIcon && onActionPress ? (
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel={actionLabel ?? 'Request location'}
              disabled={actionBusy}
              onPress={onActionPress}
              hitSlop={6}
              style={[styles.reqIconBtn, actionSent && styles.reqIconBtnSent]}
            >
              <Ionicons
                name={actionBusy ? 'hourglass-outline' : actionIcon}
                size={15}
                color={colors.accent}
              />
            </ScalePressable>
          ) : null}
        </View>
        {locating ? (
          <View style={styles.locSkeleton}>
            <SkeletonBlock width="64%" height={12} borderRadius={6} />
            <SkeletonBlock width="48%" height={10} borderRadius={5} />
          </View>
        ) : point ? (
          <>
            <Text style={styles.placeLine} numberOfLines={2}>
              {place ?? 'Finding exact location…'}
            </Text>
            <Text style={styles.coords} numberOfLines={1}>
              {point.latitude.toFixed(4)}, {point.longitude.toFixed(4)}
              {point.accuracy_meters != null ? `  ·  ±${Math.round(point.accuracy_meters)} m` : ''}
              {telemetry ? `  ·  ${telemetry}` : ''}
            </Text>
          </>
        ) : (
          <Text style={styles.meta}>No location shared yet</Text>
        )}
      </View>
    </View>
  );
}

function ConsentRow({
  icon,
  label,
  detail,
  value,
  disabled,
  onValueChange,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail: string;
  value: boolean;
  disabled: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.consentRow}>
      <View style={[styles.iconBadge, value && styles.iconBadgeActive]}>
        <Ionicons name={icon} size={17} color={value ? colors.accent : colors.textSubtle} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.meta}>{detail}</Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: 'rgba(255,255,255,0.12)', true: 'rgba(45, 212, 191, 0.34)' }}
        thumbColor={value ? colors.accent : '#9DB0AA'}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  flex: { flex: 1, minWidth: 0 },
  stack: { gap: 14 },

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
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  statusBadgeLive: {
    backgroundColor: 'rgba(45, 212, 191, 0.10)',
    borderColor: 'rgba(45, 212, 191, 0.28)',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.textSubtle,
  },
  statusDotLive: { backgroundColor: colors.accent },
  statusText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 11.5,
    fontWeight: '500',
  },
  statusTextLive: { color: colors.accent },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    alignItems: 'center',
    gap: 10,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  cardTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 17, fontWeight: '600' },
  body: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 13.5, lineHeight: 19, textAlign: 'center' },

  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  actionBtn: {
    height: 46,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  primaryBtn: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    height: 46,
    paddingHorizontal: 18,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  neutralBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
  },
  neutralBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14,
    fontWeight: '500',
  },

  warnBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  warnText: {
    fontFamily: fontFamily.regular,
    flex: 1,
    color: colors.dangerText,
    fontSize: 12.5,
    lineHeight: 17,
  },

  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  groupHead: { gap: 3, marginBottom: 2 },
  sectionTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.15,
  },
  sectionSub: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12.5,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },

  locRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 2,
  },
  locDotWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  locDotWrapLive: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
  },
  locDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.textSubtle,
  },
  locDotLive: { backgroundColor: colors.accent },
  reqIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.30)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  reqIconBtnSent: {
    backgroundColor: 'rgba(45, 212, 191, 0.22)',
    borderColor: colors.accent,
  },
  locTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  locSkeleton: {
    gap: 6,
    marginTop: 5,
  },
  locState: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
  },
  locStateLive: { color: colors.accent },
  placeLine: {
    fontFamily: fontFamily.medium,
    color: '#C7D6D1',
    fontSize: 12.5,
    marginTop: 2,
  },
  coords: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
    marginTop: 1,
  },
  mapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
  mapRowText: {
    fontFamily: fontFamily.medium,
    flex: 1,
    color: colors.text,
    fontSize: 14,
    fontWeight: '500',
  },

  consentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.gap,
    paddingVertical: 2,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeActive: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.28)',
  },
  rowLabel: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  meta: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    lineHeight: 16.5,
    marginTop: 1,
  },
});
