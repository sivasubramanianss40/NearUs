import * as Location from 'expo-location';
import { supabase } from '@/services/supabase';
import { collectDeviceTelemetry } from '@/services/telemetry';

export type SharingPreferences = {
  location_enabled: boolean;
  background_location_enabled: boolean;
  emergency_location_enabled: boolean;
  emergency_audio_preference: boolean;
  emergency_video_preference: boolean;
};

export type LocationUpdate = {
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  battery_level: number | null;
  battery_charging: boolean | null;
  network_type: string | null;
  network_connected: boolean | null;
  updated_at: string;
};

export const defaultSharingPreferences: SharingPreferences = {
  location_enabled: false,
  background_location_enabled: false,
  emergency_location_enabled: false,
  emergency_audio_preference: false,
  emergency_video_preference: false,
};

function isMissingColumnOrSignature(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : '';
  return /does not exist|schema cache|Could not find the function|PGRST202/i.test(msg);
}

/** Coerces PostgREST/Broadcast rows safely so numeric strings never drop a live pin. */
export function normalizeLocationRow(raw: unknown): LocationUpdate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const userId = typeof r.user_id === 'string' ? r.user_id : null;
  const lat = typeof r.latitude === 'number' ? r.latitude : Number(r.latitude);
  const lon = typeof r.longitude === 'number' ? r.longitude : Number(r.longitude);
  if (!userId || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const toOptNum = (v: unknown) => {
    if (v === null || v === undefined) return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    user_id: userId,
    latitude: lat,
    longitude: lon,
    accuracy_meters: toOptNum(r.accuracy_meters),
    battery_level: toOptNum(r.battery_level),
    battery_charging: typeof r.battery_charging === 'boolean' ? r.battery_charging : null,
    network_type: typeof r.network_type === 'string' ? r.network_type : null,
    network_connected: typeof r.network_connected === 'boolean' ? r.network_connected : null,
    updated_at: typeof r.updated_at === 'string' && r.updated_at ? r.updated_at : new Date().toISOString(),
  };
}

let cachedTelemetry: { value: Awaited<ReturnType<typeof collectDeviceTelemetry>>; at: number } | null = null;
let fullLocationRpcSupported: boolean | null = null;

async function getFastTelemetry() {
  const now = Date.now();
  if (cachedTelemetry && now - cachedTelemetry.at < 30_000) {
    return cachedTelemetry.value;
  }
  const value = await collectDeviceTelemetry();
  cachedTelemetry = { value, at: now };
  return value;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('GPS request timed out')), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

export async function loadSharingPreferences(userId: string): Promise<SharingPreferences> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const full = await supabase
    .from('permissions')
    .select('location_enabled,background_location_enabled,emergency_location_enabled,emergency_audio_preference,emergency_video_preference')
    .eq('user_id', userId)
    .maybeSingle();

  if (!full.error) {
    return (full.data ? { ...defaultSharingPreferences, ...full.data } : defaultSharingPreferences) as SharingPreferences;
  }
  if (!isMissingColumnOrSignature(full.error)) throw full.error;

  // Backward-compatible fallback if migration 202612260004 hasn't been applied yet.
  const base = await supabase
    .from('permissions')
    .select('location_enabled,emergency_location_enabled,emergency_audio_preference,emergency_video_preference')
    .eq('user_id', userId)
    .maybeSingle();
  if (base.error) throw base.error;
  return (base.data ? { ...defaultSharingPreferences, ...base.data } : defaultSharingPreferences) as SharingPreferences;
}

export async function setSharingPreferences(values: SharingPreferences) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const full = await supabase.rpc('set_sharing_preferences', {
    enable_location: values.location_enabled,
    enable_emergency_location: values.emergency_location_enabled,
    allow_emergency_audio: values.emergency_audio_preference,
    allow_emergency_video: values.emergency_video_preference,
    enable_background_location: values.background_location_enabled,
  });
  if (!full.error) return;
  if (!isMissingColumnOrSignature(full.error)) throw full.error;

  const base = await supabase.rpc('set_sharing_preferences', {
    enable_location: values.location_enabled,
    enable_emergency_location: values.emergency_location_enabled,
    allow_emergency_audio: values.emergency_audio_preference,
    allow_emergency_video: values.emergency_video_preference,
  });
  if (base.error) throw base.error;
}

export async function publishCoordinates(position: Location.LocationObject) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const telemetry = await getFastTelemetry();
  if (fullLocationRpcSupported !== false) {
    const full = await supabase.rpc('upsert_my_location', {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      accuracy: position.coords.accuracy,
      battery_lvl: telemetry.battery_level,
      charging: telemetry.battery_charging,
      net_type: telemetry.network_type,
      net_connected: telemetry.network_connected,
    });
    if (!full.error) {
      fullLocationRpcSupported = true;
      return telemetry;
    }
    if (!isMissingColumnOrSignature(full.error)) throw full.error;
    fullLocationRpcSupported = false;
  }

  const base = await supabase.rpc('upsert_my_location', {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    accuracy: position.coords.accuracy,
  });
  if (base.error) throw base.error;
  return telemetry;
}

export async function publishCurrentLocation(onQuickFix?: (position: Location.LocationObject) => void) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error('Location permission was not granted. You can enable it later in device settings.');
  }
  const lastKnown = await Location.getLastKnownPositionAsync({
    maxAge: 120_000,
    requiredAccuracy: 150,
  }).catch(() => null);
  if (lastKnown) {
    onQuickFix?.(lastKnown);
  }

  let position: Location.LocationObject | null = null;
  try {
    position = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      4500,
    );
  } catch {
    try {
      position = await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        4000,
      );
    } catch {
      position = lastKnown;
    }
  }
  if (!position) {
    throw new Error('Could not get your GPS location yet. Try moving near a window or check GPS is enabled.');
  }
  onQuickFix?.(position);
  await publishCoordinates(position);
  return position;
}

export async function loadSharedLocations(userId: string, partnerId: string): Promise<LocationUpdate[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const full = await supabase
    .from('location_updates')
    .select('user_id,latitude,longitude,accuracy_meters,battery_level,battery_charging,network_type,network_connected,updated_at')
    .in('user_id', [userId, partnerId]);

  if (!full.error) return (full.data ?? []) as LocationUpdate[];
  if (!isMissingColumnOrSignature(full.error)) throw full.error;

  const base = await supabase
    .from('location_updates')
    .select('user_id,latitude,longitude,accuracy_meters,updated_at')
    .in('user_id', [userId, partnerId]);
  if (base.error) throw base.error;
  return (base.data ?? []).map((row) => ({
    ...row,
    battery_level: null,
    battery_charging: null,
    network_type: null,
    network_connected: null,
  })) as LocationUpdate[];
}
