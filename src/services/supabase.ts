import 'react-native-url-polyfill/auto';
import * as SecureStore from 'expo-secure-store';
import { createClient, type SupportedStorage } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

const secureStorage: SupportedStorage = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};

// Auth is unavailable until real project configuration is supplied. Never embed a service role key here.
export const supabase = url && anonKey
  ? createClient(url, anonKey, { auth: { storage: secureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } })
  : null;

let channelSeq = 0;

/**
 * Generates a unique per-mount Realtime channel name so Fast Refresh / remounts
 * never collide with a still-subscribed channel and throw "cannot add postgres_changes callbacks after subscribe()".
 */
export function uniqueChannelName(base: string): string {
  channelSeq += 1;
  return `${base}:${Date.now().toString(36)}-${channelSeq}`;
}
