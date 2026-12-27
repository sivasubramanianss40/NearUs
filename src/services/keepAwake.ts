import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';

const KEEP_SCREEN_ON_KEY = 'nearus.settings.keep-screen-on';

type NativeKeepAwakeModule = {
  setKeepScreenOn?: (enabled: boolean) => Promise<void>;
};

let cachedMod: NativeKeepAwakeModule | null | undefined;

function getNativeModule(): NativeKeepAwakeModule | null {
  if (Platform.OS !== 'android') return null;
  if (cachedMod !== undefined) return cachedMod;
  try {
    const mod = requireNativeModule<NativeKeepAwakeModule>('NearUsWidget');
    cachedMod = typeof mod.setKeepScreenOn === 'function' ? mod : null;
  } catch {
    cachedMod = null;
  }
  return cachedMod;
}

export async function getKeepScreenOnEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(KEEP_SCREEN_ON_KEY);
    if (raw === null) return true; // Enabled by default so NearUs stays awake while open.
    return raw === 'true';
  } catch {
    return true;
  }
}

export async function setKeepScreenOnEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEEP_SCREEN_ON_KEY, String(enabled)).catch(() => undefined);
  const mod = getNativeModule();
  if (mod?.setKeepScreenOn) {
    await mod.setKeepScreenOn(enabled).catch(() => undefined);
  }
}

export async function syncKeepScreenOn(): Promise<void> {
  const enabled = await getKeepScreenOnEnabled();
  const mod = getNativeModule();
  if (mod?.setKeepScreenOn) {
    await mod.setKeepScreenOn(enabled).catch(() => undefined);
  }
}

/**
 * Temporarily forces FLAG_KEEP_SCREEN_ON during an active/ringing call
 * without overwriting the user's saved Settings preference.
 */
export async function setCallKeepAwake(active: boolean): Promise<void> {
  if (active) {
    const mod = getNativeModule();
    if (mod?.setKeepScreenOn) {
      await mod.setKeepScreenOn(true).catch(() => undefined);
    }
    return;
  }
  await syncKeepScreenOn();
}
