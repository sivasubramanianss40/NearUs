import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/services/supabase';

export type LiveCheckinPreferences = {
  live_camera_checkin_enabled: boolean;
  live_audio_checkin_enabled: boolean;
  live_voice_drop_enabled: boolean;
};

export type MutualLiveCheckinState = {
  mine: LiveCheckinPreferences;
  partner: LiveCheckinPreferences | null;
  mutualCamera: boolean;
  mutualAudio: boolean;
  mutualVoice: boolean;
};

export const defaultLiveCheckinPreferences: LiveCheckinPreferences = {
  live_camera_checkin_enabled: false,
  live_audio_checkin_enabled: false,
  live_voice_drop_enabled: false,
};

const LOCAL_KEY = (uid: string) => `nearus.live.prefs.${uid}`;

function isMissingColumnOrRpc(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  return /does not exist|schema cache|Could not find the function|PGRST202|PGRST205/i.test(msg);
}

async function readLocal(userId: string): Promise<LiveCheckinPreferences> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_KEY(userId));
    if (!raw) return defaultLiveCheckinPreferences;
    const parsed = JSON.parse(raw) as Partial<LiveCheckinPreferences>;
    return {
      live_camera_checkin_enabled: Boolean(parsed.live_camera_checkin_enabled),
      live_audio_checkin_enabled: Boolean(parsed.live_audio_checkin_enabled),
      live_voice_drop_enabled: Boolean(parsed.live_voice_drop_enabled),
    };
  } catch {
    return defaultLiveCheckinPreferences;
  }
}

async function writeLocal(userId: string, prefs: LiveCheckinPreferences): Promise<void> {
  try {
    await AsyncStorage.setItem(LOCAL_KEY(userId), JSON.stringify(prefs));
  } catch {
    // Best-effort local persistence.
  }
}

export async function loadMyLiveCheckinPreferences(userId: string): Promise<LiveCheckinPreferences> {
  const local = await readLocal(userId);
  if (!supabase) return local;
  try {
    const { data, error } = await supabase
      .from('permissions')
      .select('live_camera_checkin_enabled,live_audio_checkin_enabled,live_voice_drop_enabled')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      if (isMissingColumnOrRpc(error)) return local;
      return local;
    }
    if (!data) return local;
    const merged: LiveCheckinPreferences = {
      live_camera_checkin_enabled: Boolean(data.live_camera_checkin_enabled),
      live_audio_checkin_enabled: Boolean(data.live_audio_checkin_enabled),
      live_voice_drop_enabled: Boolean(data.live_voice_drop_enabled),
    };
    await writeLocal(userId, merged);
    return merged;
  } catch {
    return local;
  }
}

export async function saveMyLiveCheckinPreferences(
  userId: string,
  next: LiveCheckinPreferences,
): Promise<void> {
  await writeLocal(userId, next);
  if (!supabase) return;
  try {
    const { error } = await supabase.rpc('set_live_checkin_preferences', {
      allow_camera: next.live_camera_checkin_enabled,
      allow_audio: next.live_audio_checkin_enabled,
      allow_voice: next.live_voice_drop_enabled,
    });
    if (error && !isMissingColumnOrRpc(error)) {
      throw error;
    }
  } catch (error) {
    if (!isMissingColumnOrRpc(error)) {
      // Keep local preference persisted cleanly while offline or pre-migration.
    }
  }
}

export async function loadMutualLiveCheckinState(
  userId: string,
  partnerId: string | null,
): Promise<MutualLiveCheckinState> {
  const mine = await loadMyLiveCheckinPreferences(userId);
  let partner: LiveCheckinPreferences | null = null;

  if (supabase && partnerId) {
    try {
      const { data, error } = await supabase
        .from('permissions')
        .select('live_camera_checkin_enabled,live_audio_checkin_enabled,live_voice_drop_enabled')
        .eq('user_id', partnerId)
        .maybeSingle();
      if (!error && data) {
        partner = {
          live_camera_checkin_enabled: Boolean(data.live_camera_checkin_enabled),
          live_audio_checkin_enabled: Boolean(data.live_audio_checkin_enabled),
          live_voice_drop_enabled: Boolean(data.live_voice_drop_enabled),
        };
      }
    } catch {
      partner = null;
    }
  }

  return {
    mine,
    partner,
    mutualCamera: mine.live_camera_checkin_enabled && (partner?.live_camera_checkin_enabled ?? false),
    mutualAudio: mine.live_audio_checkin_enabled && (partner?.live_audio_checkin_enabled ?? false),
    mutualVoice: mine.live_voice_drop_enabled && (partner?.live_voice_drop_enabled ?? false),
  };
}
