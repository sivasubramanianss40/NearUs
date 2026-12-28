import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { saveCloudAppSettings } from '@/services/cloudSettings';
import { supabase } from '@/services/supabase';

const ENABLED_KEY = 'nearus.protect.enabled';
const PIN_HASH_KEY = 'nearus.protect.pin_hash';
const PIN_SALT_KEY = 'nearus.protect.pin_salt';

export const DISCREET_NOTIFICATION_TITLE = 'NearUs';
export const DISCREET_NOTIFICATION_BODY = 'You got a notification from NearUs';

type Listener = (enabled: boolean) => void;

let cachedEnabled = false;
let hydrated = false;
const listeners = new Set<Listener>();

function emit(enabled: boolean) {
  cachedEnabled = enabled;
  listeners.forEach((fn) => fn(enabled));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPin(salt: string, pin: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `nearus:protect:v1:${salt}:${pin}`,
  );
}

/** Synchronous snapshot of current "Protect my love" state. */
export function isProtectMyLoveEnabledSync(): boolean {
  return cachedEnabled;
}

/** True after initial AsyncStorage hydration finishes. */
export function isProtectMyLoveHydrated(): boolean {
  return hydrated;
}

/** Subscribes to changes in "Protect my love" (enabled/disabled). */
export function subscribeProtectMyLove(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Loads persisted "Protect my love" state from device storage. */
export async function loadProtectMyLoveState(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(ENABLED_KEY);
    const enabled = raw === 'true';
    hydrated = true;
    emit(enabled);
    return enabled;
  } catch {
    hydrated = true;
    return cachedEnabled;
  }
}

/** Validates that a secret calculator unlock number is 4–12 ASCII digits. */
export function isValidProtectPin(pin: string): boolean {
  return /^\d{4,12}$/.test(pin.trim());
}

/**
 * Turns ON "Protect my love": hashes the secret number locally in SecureStore
 * (never uploaded), marks the app disguised, and enables discreet notifications
 * on Supabase so background pushes only say "You got a notification from NearUs".
 */
export async function enableProtectMyLove(pin: string, userId?: string | null): Promise<void> {
  const clean = pin.trim();
  if (!isValidProtectPin(clean)) {
    throw new Error('Enter a secret number with 4 to 12 digits.');
  }
  const saltBytes = await Crypto.getRandomBytesAsync(16);
  const salt = bytesToHex(saltBytes);
  const digest = await hashPin(salt, clean);

  await Promise.all([
    SecureStore.setItemAsync(PIN_SALT_KEY, salt),
    SecureStore.setItemAsync(PIN_HASH_KEY, digest),
    AsyncStorage.setItem(ENABLED_KEY, 'true'),
  ]);

  hydrated = true;
  emit(true);

  if (userId) {
    void saveCloudAppSettings(userId, { discreet_notifications: true });
  }
}

/**
 * Verifies a candidate number typed before "=" in the Calculator disguise.
 * When it matches, turns OFF "Protect my love", clears the local PIN hash,
 * restores normal notification text on Supabase, and returns true.
 */
export async function verifyAndUnlockProtectMyLove(candidate: string, userId?: string | null): Promise<boolean> {
  const clean = candidate.trim();
  if (!/^\d{4,12}$/.test(clean)) return false;

  const [salt, expectedHash] = await Promise.all([
    SecureStore.getItemAsync(PIN_SALT_KEY).catch(() => null),
    SecureStore.getItemAsync(PIN_HASH_KEY).catch(() => null),
  ]);
  if (!salt || !expectedHash) return false;

  const actualHash = await hashPin(salt, clean);
  if (actualHash !== expectedHash) return false;

  await disableProtectMyLove(userId);
  return true;
}

/** Turns OFF "Protect my love" and restores normal NearUs notifications. */
export async function disableProtectMyLove(userId?: string | null): Promise<void> {
  await Promise.all([
    AsyncStorage.setItem(ENABLED_KEY, 'false'),
    SecureStore.deleteItemAsync(PIN_SALT_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(PIN_HASH_KEY).catch(() => undefined),
  ]);

  hydrated = true;
  emit(false);

  if (userId) {
    void saveCloudAppSettings(userId, { discreet_notifications: false });
  }
}

let partnerRpcAvailable: boolean | null = null;

/** Checks whether the paired partner currently has "Protect my love" turned on. */
export async function fetchPartnerProtectStatus(): Promise<boolean> {
  if (!supabase || partnerRpcAvailable === false) return false;
  try {
    const { data, error } = await supabase.rpc('get_partner_protect_status');
    if (error) {
      if (/does not exist|schema cache|PGRST202/i.test(error.message ?? '')) {
        partnerRpcAvailable = false;
      }
      return false;
    }
    partnerRpcAvailable = true;
    return data === true;
  } catch {
    return false;
  }
}
