import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';

const SHAKE_KEY = 'nearus.shake-sos.enabled';

type NativeShakeModule = {
  setShakeSosEnabled?: (enabled: boolean) => Promise<void>;
  addListener?: (eventName: string, listener: (payload: { gForce?: number }) => void) => { remove: () => void };
};

let cachedMod: NativeShakeModule | null | undefined;

function getNativeModule(): NativeShakeModule | null {
  if (Platform.OS !== 'android') return null;
  if (cachedMod !== undefined) return cachedMod;
  try {
    const mod = requireNativeModule<NativeShakeModule>('NearUsWidget');
    cachedMod = typeof mod.setShakeSosEnabled === 'function' ? mod : null;
  } catch {
    cachedMod = null;
  }
  return cachedMod;
}

export async function getShakeSosEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(SHAKE_KEY);
    if (raw === null) return true; // Enabled by default for safety.
    return raw === 'true';
  } catch {
    return true;
  }
}

export async function setShakeSosEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(SHAKE_KEY, String(enabled)).catch(() => undefined);
  const mod = getNativeModule();
  if (mod && typeof mod.setShakeSosEnabled === 'function') {
    await mod.setShakeSosEnabled(enabled).catch(() => undefined);
  }
}

export async function syncShakeSosSetting(): Promise<boolean> {
  const enabled = await getShakeSosEnabled();
  const mod = getNativeModule();
  if (mod && typeof mod.setShakeSosEnabled === 'function') {
    await mod.setShakeSosEnabled(enabled).catch(() => undefined);
  }
  return enabled;
}

export function subscribeShakeSos(onShake: () => void): () => void {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== 'function') return () => undefined;
  try {
    const sub = mod.addListener('onShakeSos', () => {
      onShake();
    });
    return () => {
      try {
        sub.remove();
      } catch {
        // Ignore cleanup errors.
      }
    };
  } catch {
    return () => undefined;
  }
}
