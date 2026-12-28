import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractionManager, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { supabase, uniqueChannelName } from '@/services/supabase';
import { loadRecentHeartbeats, sendHeartbeat, type HeartbeatEvent, type HeartbeatType } from '@/services/pairing';
import { loadRecentCalls, type CallSession } from '@/services/calls';
import { type EmergencySession } from '@/services/emergency';
import { readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { formatRelativeTime } from '@/utils/format';
import { AffectionIcon, ModernRefreshScroll, ScalePressable, StatusPill } from '@/components/ui/UiBundle';
import { colors, fontFamily } from '@/theme/tokens';
import { Alert } from '@/services/alert';

export const NOTIF_LAST_SEEN_KEY = (uid: string) => `nearus.notifications.last-seen.${uid}`;
const NOTIF_CACHE_KEY = (uid: string) => `nearus.cache.notifications.${uid}`;
const INITIAL_VISIBLE_COUNT = 16;

// Module-level snapshot so re-opening Activity paints instantaneously on Frame 0
// with zero skeleton flash and zero AsyncStorage wait.
let memoryFeedCache: (CachedFeed & { lastSeenMs?: number }) | null = null;

type FilterKey = 'all' | 'moments' | 'safety';

type CachedFeed = {
  coupleId: string | null;
  partnerId: string | null;
  partnerName: string;
  heartbeats: HeartbeatEvent[];
  emergencies: EmergencySession[];
  calls: CallSession[];
};

type FeedItem =
  | { kind: 'heartbeat'; id: string; at: string; ts: number; event: HeartbeatEvent; fromPartner: boolean }
  | { kind: 'emergency'; id: string; at: string; ts: number; session: EmergencySession; fromPartner: boolean }
  | { kind: 'call'; id: string; at: string; ts: number; call: CallSession; fromPartner: boolean };

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'moments', label: 'Moments' },
  { key: 'safety', label: 'Safety' },
];

const HEARTBEAT_COPY: Record<HeartbeatType, (name: string) => { title: string; body: string }> = {
  thinking_of_you: (n) => ({ title: `${n} is thinking of you`, body: 'A quiet tap to say you’re on their mind.' }),
  hug: (n) => ({ title: `Warm hug from ${n}`, body: 'Holding you close across the miles.' }),
  kiss: (n) => ({ title: `A kiss from ${n}`, body: 'Sending a soft kiss your way.' }),
  missing_you: (n) => ({ title: `${n} misses you`, body: 'Counting down until you’re together again.' }),
  good_morning: (n) => ({ title: `Good morning from ${n}`, body: 'Hope your day starts soft and bright.' }),
  good_night: (n) => ({ title: `Good night from ${n}`, body: 'Rest easy. Always close, even while you sleep.' }),
  custom: (n) => ({ title: `Note from ${n}`, body: '' }),
};

const FeedRow = memo(function FeedRow({
  item,
  firstName,
  isLast,
  isUnread,
  replying,
  onHugBack,
  onOpenEmergency,
  onOpenConnect,
}: {
  item: FeedItem;
  firstName: string;
  isLast: boolean;
  isUnread: boolean;
  replying: boolean;
  onHugBack: (id: string) => void;
  onOpenEmergency: () => void;
  onOpenConnect: () => void;
}) {
  if (item.kind === 'heartbeat') {
    const ev = item.event;
    const copyFn = HEARTBEAT_COPY[ev.event_type] ?? HEARTBEAT_COPY.thinking_of_you;
    const copy = copyFn(item.fromPartner ? firstName : 'You');
    const bodyText = ev.event_type === 'custom'
      ? (ev.message ? `“${ev.message}”` : 'Sent a private note.')
      : copy.body;
    const isMemoryNote = ev.event_type === 'custom' && typeof ev.message === 'string'
      && /Special date added|New memory added|New photo memory added/i.test(ev.message);
    const titleText = item.fromPartner
      ? (isMemoryNote
          ? ev.message?.startsWith('Special date')
            ? `${firstName} added a special date`
            : `${firstName} added a memory`
          : copy.title)
      : ev.event_type === 'custom'
        ? (isMemoryNote
            ? ev.message?.startsWith('Special date')
              ? 'You added a special date'
              : 'You added a memory'
            : 'You sent a note')
        : `You sent ${ev.event_type.replaceAll('_', ' ')}`;

    return (
      <View style={[styles.row, !isLast && styles.rowBorder]}>
        <View style={[styles.rowIcon, item.fromPartner && styles.rowIconTeal]}>
          <AffectionIcon
            type={ev.event_type === 'custom' ? 'thinking_of_you' : ev.event_type}
            size={18}
            color={item.fromPartner ? colors.accent : '#DCE6E2'}
          />
        </View>
        <View style={styles.rowBody}>
          <View style={styles.rowHead}>
            <Text style={styles.rowTitle} numberOfLines={1}>{titleText}</Text>
            <Text style={styles.rowTime}>{formatRelativeTime(ev.created_at)}</Text>
          </View>
          <Text style={styles.rowSub} numberOfLines={2}>{bodyText}</Text>
          {isMemoryNote || item.fromPartner ? (
            <View style={styles.actionRow}>
              {isMemoryNote ? (
                <ScalePressable
                  accessibilityRole="button"
                  onPress={() => router.push('/(tabs)/memories')}
                  style={styles.quickPill}
                >
                  <Text style={styles.quickPillText}>View in Memories</Text>
                </ScalePressable>
              ) : null}
              {item.fromPartner && !isMemoryNote ? (
                <ScalePressable
                  accessibilityRole="button"
                  disabled={replying}
                  onPress={() => onHugBack(item.id)}
                  style={styles.quickPill}
                >
                  <Text style={styles.quickPillText}>{replying ? 'Sending…' : 'Hug back'}</Text>
                </ScalePressable>
              ) : null}
            </View>
          ) : null}
        </View>
        {isUnread ? <View style={styles.unreadDot} /> : null}
      </View>
    );
  }

  if (item.kind === 'emergency') {
    const em = item.session;
    const isActive = em.status === 'active';
    const isSos = em.activation_level === 'sos';
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onOpenEmergency}
        style={[styles.row, !isLast && styles.rowBorder]}
      >
        <View style={[styles.rowIcon, isSos ? styles.rowIconDanger : styles.rowIconTeal]}>
          <Ionicons
            name={isSos ? 'warning' : 'shield-checkmark-outline'}
            size={18}
            color={isSos ? colors.dangerText : colors.accent}
          />
        </View>
        <View style={styles.rowBody}>
          <View style={styles.rowHead}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {item.fromPartner
                ? (isSos ? `${firstName} triggered SOS` : `${firstName} asked for a check-in`)
                : (isSos ? 'You triggered SOS' : 'You sent a check-in')}
            </Text>
            <Text style={styles.rowTime}>{formatRelativeTime(em.started_at)}</Text>
          </View>
          <View style={styles.metaLine}>
            <StatusPill
              label={isActive ? 'ACTIVE' : em.status.toUpperCase()}
              tone={isActive && isSos ? 'danger' : isActive ? 'accent' : 'neutral'}
              pulse={isActive}
            />
            <Text style={styles.rowSub}>Tap to open Safety Center</Text>
          </View>
        </View>
      </Pressable>
    );
  }

  const call = item.call;
  const isMissed = call.status === 'missed' || call.status === 'declined';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpenConnect}
      style={[styles.row, !isLast && styles.rowBorder]}
    >
      <View style={[styles.rowIcon, isMissed && styles.rowIconDanger]}>
        <Ionicons
          name={call.call_type === 'audio' ? 'call-outline' : call.call_type === 'audio_listen' ? 'mic-outline' : 'videocam-outline'}
          size={18}
          color={isMissed ? colors.dangerText : '#DCE6E2'}
        />
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowHead}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {call.call_type === 'camera_front' || call.call_type === 'camera_back'
              ? 'Camera check-in'
              : call.call_type === 'audio_listen'
                ? 'Audio check-in'
                : call.call_type === 'video'
                  ? 'Video call'
                  : 'Voice call'}
            {item.fromPartner ? ` from ${firstName}` : ` to ${firstName}`}
          </Text>
          <Text style={styles.rowTime}>{formatRelativeTime(call.started_at)}</Text>
        </View>
        <Text style={styles.rowSub}>
          {call.status === 'missed'
            ? 'Missed call · tap to call back'
            : call.status === 'declined'
              ? 'Declined'
              : call.status === 'ended'
                ? 'Ended'
                : call.status}
        </Text>
      </View>
    </Pressable>
  );
});

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const [partnerId, setPartnerId] = useState<string | null>(() => memoryFeedCache?.partnerId ?? null);
  const [partnerName, setPartnerName] = useState(() => memoryFeedCache?.partnerName || 'Your partner');
  const [coupleId, setCoupleId] = useState<string | null>(() => memoryFeedCache?.coupleId ?? null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [heartbeats, setHeartbeats] = useState<HeartbeatEvent[]>(() => memoryFeedCache?.heartbeats ?? []);
  const [emergencies, setEmergencies] = useState<EmergencySession[]>(() => memoryFeedCache?.emergencies ?? []);
  const [calls, setCalls] = useState<CallSession[]>(() => memoryFeedCache?.calls ?? []);
  const [lastSeenMs, setLastSeenMs] = useState<number>(() => memoryFeedCache?.lastSeenMs ?? 0);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [ready, setReady] = useState(() => memoryFeedCache !== null);
  const [refreshing, setRefreshing] = useState(false);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const partnerNameRef = useRef(partnerName);
  partnerNameRef.current = partnerName;
  const markedReadRef = useRef(false);
  const mountedRef = useRef(true);

  const firstName = partnerName.trim().split(' ')[0] || 'Your partner';

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const markAllRead = useCallback(async (uid: string) => {
    const nowIso = new Date().toISOString();
    await AsyncStorage.setItem(NOTIF_LAST_SEEN_KEY(uid), nowIso).catch(() => undefined);
    markedReadRef.current = true;
  }, []);

  const refresh = useCallback(async (shouldMarkRead = false) => {
    try {
      if (!supabase) return;
      const user = await resolveConnectedUser();
      if (!user || !mountedRef.current) return;

      const { data: pairing } = await supabase
        .from('couples')
        .select('id,user_one,user_two')
        .eq('status', 'active')
        .or(`user_one.eq.${user.id},user_two.eq.${user.id}`)
        .maybeSingle();

      if (!mountedRef.current) return;

      if (!pairing) {
        setCoupleId(null);
        setPartnerId(null);
        setHeartbeats([]);
        setEmergencies([]);
        setCalls([]);
        setReady(true);
        return;
      }

      const pId = pairing.user_one === user.id ? pairing.user_two : pairing.user_one;

      const [profileRes, hbRows, emRes, callRows] = await Promise.all([
        supabase.from('profiles').select('display_name').eq('id', pId).maybeSingle(),
        loadRecentHeartbeats(pairing.id).catch(() => [] as HeartbeatEvent[]),
        supabase
          .from('emergency_sessions')
          .select('id,activated_by,status,activation_level,started_at,acknowledged_at,acknowledged_by,ended_at')
          .eq('couple_id', pairing.id)
          .order('started_at', { ascending: false })
          .limit(12),
        loadRecentCalls(pairing.id, 12).catch(() => [] as CallSession[]),
      ]);

      if (!mountedRef.current) return;

      const nextName = profileRes.data?.display_name ?? partnerNameRef.current;
      const nextEmergencies = (!emRes.error && Array.isArray(emRes.data))
        ? (emRes.data as EmergencySession[])
        : [];

      setCoupleId(pairing.id);
      setPartnerId(pId);
      if (profileRes.data?.display_name) setPartnerName(profileRes.data.display_name);
      setHeartbeats(hbRows);
      setEmergencies(nextEmergencies);
      setCalls(callRows);
      setReady(true);

      const snapshot: CachedFeed = {
        coupleId: pairing.id,
        partnerId: pId,
        partnerName: nextName,
        heartbeats: hbRows,
        emergencies: nextEmergencies,
        calls: callRows,
      };
      memoryFeedCache = { ...snapshot, lastSeenMs: memoryFeedCache?.lastSeenMs ?? 0 };
      void AsyncStorage.setItem(NOTIF_CACHE_KEY(user.id), JSON.stringify(snapshot)).catch(() => undefined);

      if (shouldMarkRead || !markedReadRef.current) {
        void markAllRead(user.id);
      }
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }, [markAllRead]);

  // Instant Frame-1 hydration from local snapshot; defer live Supabase sync until transition settles.
  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void } | null = null;

    void (async () => {
      const cached = await readCachedAccount();
      if (cancelled || !cached) {
        if (!cancelled) void refresh(true);
        return;
      }

      const [rawFeed, savedSeen] = await Promise.all([
        AsyncStorage.getItem(NOTIF_CACHE_KEY(cached.userId)).catch(() => null),
        AsyncStorage.getItem(NOTIF_LAST_SEEN_KEY(cached.userId)).catch(() => null),
      ]);

      if (cancelled) return;

      if (savedSeen) setLastSeenMs(new Date(savedSeen).getTime() || 0);

      if (rawFeed) {
        try {
          const feed = JSON.parse(rawFeed) as CachedFeed;
          memoryFeedCache = { ...feed, lastSeenMs: savedSeen ? new Date(savedSeen).getTime() || 0 : 0 };
          setCoupleId(feed.coupleId);
          setPartnerId(feed.partnerId);
          if (feed.partnerName) setPartnerName(feed.partnerName);
          if (Array.isArray(feed.heartbeats)) setHeartbeats(feed.heartbeats);
          if (Array.isArray(feed.emergencies)) setEmergencies(feed.emergencies);
          if (Array.isArray(feed.calls)) setCalls(feed.calls);
        } catch {
          setCoupleId(cached.pairing?.id ?? null);
          setPartnerId(cached.partnerId);
          if (cached.partnerName) setPartnerName(cached.partnerName);
          if (cached.heartbeats.length) setHeartbeats(cached.heartbeats);
        }
      } else {
        setCoupleId(cached.pairing?.id ?? null);
        setPartnerId(cached.partnerId);
        if (cached.partnerName) setPartnerName(cached.partnerName);
        if (cached.heartbeats.length) setHeartbeats(cached.heartbeats);
      }

      setReady(true);
      void markAllRead(cached.userId);

      // Run live fetch right after fade transition completes so navigation stays 60fps.
      task = InteractionManager.runAfterInteractions(() => {
        if (!cancelled) void refresh(false);
      });
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [markAllRead, refresh]);

  useEffect(() => {
    if (!coupleId || !supabase) return;
    const ch = supabase
      .channel(uniqueChannelName(`notifications-feed:${coupleId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'heartbeat_events', filter: `couple_id=eq.${coupleId}` }, () => {
        void refresh(false);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'emergency_sessions', filter: `couple_id=eq.${coupleId}` }, () => {
        void refresh(false);
      })
      .subscribe();
    return () => { void supabase?.removeChannel(ch); };
  }, [coupleId, refresh]);

  const allItems = useMemo<FeedItem[]>(() => {
    const merged: FeedItem[] = [
      ...heartbeats.map((event) => ({
        kind: 'heartbeat' as const,
        id: `hb-${event.id}`,
        at: event.created_at,
        ts: Date.parse(event.created_at) || 0,
        event,
        fromPartner: !!(partnerId && event.sender_id === partnerId),
      })),
      ...emergencies.map((session) => ({
        kind: 'emergency' as const,
        id: `em-${session.id}`,
        at: session.started_at,
        ts: Date.parse(session.started_at) || 0,
        session,
        fromPartner: !!(partnerId && session.activated_by === partnerId),
      })),
      ...calls.map((call) => ({
        kind: 'call' as const,
        id: `call-${call.id}`,
        at: call.started_at,
        ts: Date.parse(call.started_at) || 0,
        call,
        fromPartner: !!(partnerId && call.caller_id === partnerId),
      })),
    ];
    merged.sort((a, b) => b.ts - a.ts);
    return merged;
  }, [heartbeats, emergencies, calls, partnerId]);

  const items = useMemo<FeedItem[]>(() => {
    if (filter === 'moments') return allItems.filter((i) => i.kind === 'heartbeat');
    if (filter === 'safety') return allItems.filter((i) => i.kind === 'emergency' || i.kind === 'call');
    return allItems;
  }, [allItems, filter]);

  const visibleItems = useMemo(() => items.slice(0, visibleCount), [items, visibleCount]);

  const handleHugBack = useCallback(async (itemId: string) => {
    if (replyingId) return;
    tapHaptic();
    setReplyingId(itemId);
    try {
      const target = items.find((i) => i.id === itemId);
      const replyContext = target?.kind === 'heartbeat'
        ? {
            replyToKind: target.event.event_type,
            replyToPreview: target.event.event_type === 'custom' && target.event.message
              ? target.event.message.slice(0, 60)
              : undefined,
          }
        : undefined;
      await sendHeartbeat('hug', undefined, replyContext);
      successHaptic();
      void refresh(false);
    } catch (error) {
      Alert.alert('Could not send', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setReplyingId(null);
    }
  }, [items, replyingId, refresh]);

  const handleOpenEmergency = useCallback(() => {
    tapHaptic();
    router.push('/emergency');
  }, []);

  const handleOpenConnect = useCallback(() => {
    tapHaptic();
    router.push('/(tabs)/connect' as unknown as Href);
  }, []);

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 12, 22),
            paddingBottom: Math.max(insets.bottom + 24, 34),
          },
        ]}
        showsVerticalScrollIndicator={false}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void refresh(true);
        }}
      >
        {/* Minimal header */}
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            style={styles.headerBtn}
          >
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.title}>Activity</Text>
            <Text style={styles.subtitle}>Moments, calls & safety alerts</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notification settings"
            onPress={() => {
              tapHaptic();
              router.push('/(tabs)/settings' as unknown as Href);
            }}
            style={styles.headerBtn}
          >
            <Ionicons name="options-outline" size={18} color={colors.text} />
          </Pressable>
        </View>

        {/* Filter pills */}
        <View style={styles.filterRow}>
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <ScalePressable
                key={f.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  tapHaptic();
                  setFilter(f.key);
                }}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>{f.label}</Text>
              </ScalePressable>
            );
          })}
        </View>

        {/* Empty / Loading / List */}
        {!ready ? (
          <View style={styles.skeletonCard}>
            {[0, 1, 2, 3].map((idx) => (
              <View key={idx} style={[styles.skeletonRow, idx < 3 && styles.rowBorder]}>
                <View style={styles.skeletonCircle} />
                <View style={styles.skeletonLines}>
                  <View style={styles.skeletonLineWide} />
                  <View style={styles.skeletonLineShort} />
                </View>
              </View>
            ))}
          </View>
        ) : !coupleId ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="notifications-outline" size={22} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>Nothing here yet</Text>
            <Text style={styles.emptyBody}>
              Pair with your partner to see hugs, notes, calls, and safety alerts in one quiet feed.
            </Text>
            <ScalePressable
              accessibilityRole="button"
              onPress={handleOpenConnect}
              style={styles.emptyBtn}
            >
              <Text style={styles.emptyBtnText}>Go to Connect</Text>
            </ScalePressable>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="checkmark-outline" size={22} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>All caught up</Text>
            <Text style={styles.emptyBody}>
              New moments, calls, and emergency check-ins from {firstName} will appear right here.
            </Text>
          </View>
        ) : (
          <View style={styles.feedCard}>
            {visibleItems.map((item, idx) => (
              <FeedRow
                key={item.id}
                item={item}
                firstName={firstName}
                isLast={idx === visibleItems.length - 1 && items.length <= visibleCount}
                isUnread={item.fromPartner && lastSeenMs > 0 && item.ts > lastSeenMs}
                replying={replyingId === item.id}
                onHugBack={handleHugBack}
                onOpenEmergency={handleOpenEmergency}
                onOpenConnect={handleOpenConnect}
              />
            ))}
            {items.length > visibleCount ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  tapHaptic();
                  setVisibleCount((n) => n + 20);
                }}
                style={styles.loadMoreRow}
              >
                <Text style={styles.loadMoreText}>
                  Show {Math.min(20, items.length - visibleCount)} more
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}

        {/* Quiet footer shortcut */}
        <Pressable
          accessibilityRole="button"
          onPress={handleOpenEmergency}
          style={styles.footerLink}
        >
          <Ionicons name="volume-high-outline" size={16} color={colors.textMuted} />
          <Text style={styles.footerLinkText}>SOS sound & DND override settings</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.textSubtle} />
        </Pressable>
      </ModernRefreshScroll>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 16 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerCenter: { flex: 1, alignItems: 'center' },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    marginTop: 1,
  },

  filterRow: { flexDirection: 'row', gap: 8 },
  filterPill: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  filterPillActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  filterText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '500',
  },
  filterTextActive: {
    color: colors.accent,
    fontWeight: '600',
  },

  skeletonCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  skeletonCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  skeletonLines: { flex: 1, gap: 8 },
  skeletonLineWide: {
    height: 12,
    width: '62%',
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  skeletonLineShort: {
    height: 10,
    width: '40%',
    borderRadius: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },

  feedCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  rowIconTeal: {
    backgroundColor: 'rgba(45, 212, 191, 0.11)',
    borderColor: 'rgba(45, 212, 191, 0.28)',
  },
  rowIconDanger: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  rowBody: { flex: 1, gap: 3 },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowTitle: {
    flex: 1,
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowTime: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
  },
  rowSub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
  },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  quickPill: {
    height: 30,
    paddingHorizontal: 13,
    borderRadius: 15,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  quickPillText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.accent,
    marginTop: 7,
  },

  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 32,
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 10,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(45, 212, 191, 0.11)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 16.5,
    fontWeight: '700',
  },
  emptyBody: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 270,
  },
  emptyBtn: {
    marginTop: 6,
    height: 40,
    paddingHorizontal: 20,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  emptyBtnText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 13.5,
    fontWeight: '600',
  },

  loadMoreRow: {
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13.5,
    fontWeight: '600',
  },
  footerLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  footerLinkText: {
    flex: 1,
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 13,
  },
});
