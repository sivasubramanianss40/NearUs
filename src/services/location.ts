import * as Location from 'expo-location';
import { supabase } from '@/services/supabase';

export type SharingPreferences = {
  location_enabled: boolean;
  emergency_location_enabled: boolean;
  emergency_audio_preference: boolean;
  emergency_video_preference: boolean;
};

export type LocationUpdate = {
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  updated_at: string;
};

export async function loadSharingPreferences(userId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('permissions')
    .select('location_enabled,emergency_location_enabled,emergency_audio_preference,emergency_video_preference')
    .eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return (data ?? { location_enabled: false, emergency_location_enabled: false, emergency_audio_preference: false, emergency_video_preference: false }) as SharingPreferences;
}

export async function setSharingPreferences(values: SharingPreferences) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('set_sharing_preferences', {
    enable_location: values.location_enabled,
    enable_emergency_location: values.emergency_location_enabled,
    allow_emergency_audio: values.emergency_audio_preference,
    allow_emergency_video: values.emergency_video_preference,
  });
  if (error) throw error;
}

export async function publishCurrentLocation() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Location permission was not granted. You can enable it later in device settings.');
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  const { error } = await supabase.rpc('upsert_my_location', {
    lat: position.coords.latitude,
    lon: position.coords.longitude,
    accuracy: position.coords.accuracy,
  });
  if (error) throw error;
}

export async function loadSharedLocations(userId: string, partnerId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('location_updates')
    .select('user_id,latitude,longitude,accuracy_meters,updated_at')
    .in('user_id', [userId, partnerId]);
  if (error) throw error;
  return (data ?? []) as LocationUpdate[];
}
