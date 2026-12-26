import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'nearus.cache.signed-urls.v1';
const TTL_MS = 45 * 60 * 1000; // 45 min (safe buffer under Supabase's 60 min signed URL expiry)

type Entry = { url: string; exp: number };

const mem = new Map<string, Entry>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function ensureHydrated(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, Entry>;
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v.url === 'string' && typeof v.exp === 'number' && v.exp > now) {
            mem.set(k, v);
          }
        }
      }
    } catch {
      // Ignore corrupt cache.
    } finally {
      hydrated = true;
    }
  })();
  return hydratePromise;
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const now = Date.now();
    const obj: Record<string, Entry> = {};
    for (const [k, v] of mem.entries()) {
      if (v.exp > now) obj[k] = v;
      else mem.delete(k);
    }
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(obj)).catch(() => undefined);
  }, 400);
}

export async function getCachedSignedUrl(bucket: 'avatars' | 'memories', path: string): Promise<string | null> {
  const key = `${bucket}:${path}`;
  const hit = mem.get(key);
  if (hit && hit.exp > Date.now()) return hit.url;
  await ensureHydrated();
  const after = mem.get(key);
  if (after && after.exp > Date.now()) return after.url;
  return null;
}

export function setCachedSignedUrl(bucket: 'avatars' | 'memories', path: string, url: string): void {
  mem.set(`${bucket}:${path}`, { url, exp: Date.now() + TTL_MS });
  scheduleFlush();
}

export function invalidateSignedUrl(bucket: 'avatars' | 'memories', path: string): void {
  mem.delete(`${bucket}:${path}`);
  scheduleFlush();
}

export async function clearSignedUrlCache(): Promise<void> {
  mem.clear();
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
}
