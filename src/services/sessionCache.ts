import AsyncStorage from '@react-native-async-storage/async-storage';
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/services/supabase';
import { clearSignedUrlCache } from '@/utils/signedUrlCache';
import type { HeartbeatEvent, Pairing } from '@/services/pairing';

export type CachedAccountState = {
  userId: string;
  email: string | null;
  displayName: string;
  avatarPath: string | null;
  avatarUrl: string | null;
  pairing: Pairing | null;
  partnerId: string | null;
  partnerName: string | null;
  partnerAvatarUrl: string | null;
  heartbeats: HeartbeatEvent[];
  memoryCount: number;
  memoryThumbs: string[];
  distanceKm: number | null;
  partnerLastSeen: string | null;
  updatedAt: string;
};

const CACHE_PREFIX = 'nearus.cache.account.';
const LAST_USER_KEY = 'nearus.cache.last-user';

// Instant in-memory mirrors so switching tabs never stalls on AsyncStorage disk reads.
const accountMem = new Map<string, CachedAccountState>();
let lastUserIdMem: string | null = null;
let cachedUser: { user: User; at: number } | null = null;
const USER_TTL_MS = 30_000;

export async function readCachedAccount(userId?: string): Promise<CachedAccountState | null> {
  try {
    const targetId = userId ?? lastUserIdMem ?? (await AsyncStorage.getItem(LAST_USER_KEY));
    if (!targetId) return null;
    lastUserIdMem = targetId;
    const memHit = accountMem.get(targetId);
    if (memHit) return memHit;

    const raw = await AsyncStorage.getItem(`${CACHE_PREFIX}${targetId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAccountState>;
    if (!parsed.userId) return null;
    const hydrated: CachedAccountState = {
      userId: parsed.userId,
      email: parsed.email ?? null,
      displayName: parsed.displayName ?? '',
      avatarPath: parsed.avatarPath ?? null,
      avatarUrl: parsed.avatarUrl ?? null,
      pairing: parsed.pairing ?? null,
      partnerId: parsed.partnerId ?? null,
      partnerName: parsed.partnerName ?? null,
      partnerAvatarUrl: parsed.partnerAvatarUrl ?? null,
      heartbeats: Array.isArray(parsed.heartbeats) ? parsed.heartbeats : [],
      memoryCount: typeof parsed.memoryCount === 'number' ? parsed.memoryCount : 0,
      memoryThumbs: Array.isArray(parsed.memoryThumbs) ? parsed.memoryThumbs : [],
      distanceKm: typeof parsed.distanceKm === 'number' ? parsed.distanceKm : null,
      partnerLastSeen: parsed.partnerLastSeen ?? null,
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
    accountMem.set(targetId, hydrated);
    return hydrated;
  } catch {
    return null;
  }
}

export async function writeCachedAccount(state: CachedAccountState): Promise<void> {
  lastUserIdMem = state.userId;
  accountMem.set(state.userId, state);
  try {
    await AsyncStorage.multiSet([
      [LAST_USER_KEY, state.userId],
      [`${CACHE_PREFIX}${state.userId}`, JSON.stringify(state)],
    ]);
  } catch {
    // Best-effort cache write.
  }
}

export async function clearCachedAccount(userId?: string): Promise<void> {
  cachedUser = null;
  try {
    const targetId = userId ?? lastUserIdMem ?? (await AsyncStorage.getItem(LAST_USER_KEY));
    lastUserIdMem = null;
    if (targetId) accountMem.delete(targetId);
    else accountMem.clear();
    const keys = [LAST_USER_KEY];
    if (targetId) {
      keys.push(
        `${CACHE_PREFIX}${targetId}`,
        `nearus.cache.orbit.${targetId}`,
        `nearus.cache.memories.${targetId}`,
        `nearus.cache.settings.${targetId}`,
        `nearus.cache.recent-calls.${targetId}`,
        `nearus.cache.notifications.${targetId}`,
      );
    }
    await Promise.all([
      AsyncStorage.multiRemove(keys),
      clearSignedUrlCache(),
    ]);
  } catch {
    // Best-effort cleanup.
  }
}

export async function resolveConnectedUser(): Promise<User | null> {
  if (!supabase) return null;
  if (cachedUser && Date.now() - cachedUser.at < USER_TTL_MS) {
    return cachedUser.user;
  }
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user) {
      cachedUser = { user: sessionData.session.user, at: Date.now() };
      return sessionData.session.user;
    }
  } catch {
    // Fall through to getUser.
  }
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user) cachedUser = { user: data.user, at: Date.now() };
    return data.user ?? null;
  } catch {
    return cachedUser?.user ?? null;
  }
}

export async function loadOrCreateProfile(user: User): Promise<{ display_name: string; avatar_url: string | null }> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('profiles')
    .select('display_name,avatar_url')
    .eq('id', user.id)
    .maybeSingle();

  if (error) throw error;
  if (data) return data as { display_name: string; avatar_url: string | null };

  const metaName = typeof user.user_metadata?.display_name === 'string'
    ? user.user_metadata.display_name.trim().slice(0, 80)
    : '';
  const fallbackName = metaName || user.email?.split('@')[0]?.slice(0, 80) || 'NearUs user';

  const { data: created, error: insertError } = await supabase
    .from('profiles')
    .upsert({ id: user.id, display_name: fallbackName }, { onConflict: 'id' })
    .select('display_name,avatar_url')
    .single();

  if (insertError || !created) {
    return { display_name: fallbackName, avatar_url: null };
  }
  return created as { display_name: string; avatar_url: string | null };
}

export function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  if (hour < 21) return 'Good evening';
  return 'Good night';
}

export function formatFriendlyDate(date = new Date()): string {
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
