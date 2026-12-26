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
  const telemetry = await collectDeviceTelemetry();
  const full = await supabase.rpc('upsert_my_location', {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    accuracy: position.coords.accuracy,
    battery_lvl: telemetry.battery_level,
    charging: telemetry.battery_charging,
    net_type: telemetry.network_type,
    net_connected: telemetry.network_connected,
  });
  if (!full.error) return telemetry;
  if (!isMissingColumnOrSignature(full.error)) throw full.error;

  const base = await supabase.rpc('upsert_my_location', {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    accuracy: position.coords.accuracy,
  });
  if (base.error) throw base.error;
  return telemetry;
}

export async function publishCurrentLocation() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error('Location permission was not granted. You can enable it later in device settings.');
  }
  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Highest,
  });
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
