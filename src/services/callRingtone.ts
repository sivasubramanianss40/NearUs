import { Platform, Vibration } from 'react-native';
import { requireNativeModule } from 'expo';

type NativeCallRing = {
  playCallRingtone?: () => Promise<void>;
  stopCallRingtone?: () => Promise<void>;
};

let nativeModule: NativeCallRing | null | undefined;
let ringing = false;
let autoStopTimer: ReturnType<typeof setTimeout> | null = null;

function getNative(): NativeCallRing | null {
  if (Platform.OS !== 'android') return null;
  if (nativeModule !== undefined) return nativeModule;
  try {
    nativeModule = requireNativeModule<NativeCallRing>('NearUsWidget');
  } catch {
    nativeModule = null;
  }
  return nativeModule;
}

/**
 * Starts a continuous phone-call ringtone (using the device's default system ringtone
 * on Android APK builds, plus repeating vibration) and auto-stops after 45 seconds.
 */
export function startCallRingtone(): void {
  if (ringing) return;
  ringing = true;

  if (autoStopTimer) clearTimeout(autoStopTimer);
  autoStopTimer = setTimeout(() => {
    stopCallRingtone();
  }, 45_000);

  const mod = getNative();
  if (mod && typeof mod.playCallRingtone === 'function') {
    void mod.playCallRingtone().catch(() => {
      if (ringing) Vibration.vibrate([0, 900, 700], true);
    });
    return;
  }

  // Fallback for Expo Go / older APK builds: continuous repeating call vibration.
  try {
    Vibration.vibrate([0, 900, 700], true);
  } catch {
    // Ignore on unsupported devices.
  }
}

export function stopCallRingtone(): void {
  if (autoStopTimer) {
    clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  if (!ringing) {
    // Still attempt native stop in case ring was started from a listener in another screen.
    const mod = getNative();
    if (mod && typeof mod.stopCallRingtone === 'function') {
      void mod.stopCallRingtone().catch(() => undefined);
    }
    return;
  }
  ringing = false;
  try {
    Vibration.cancel();
  } catch {
    // Ignore
  }
  const mod = getNative();
  if (mod && typeof mod.stopCallRingtone === 'function') {
    void mod.stopCallRingtone().catch(() => undefined);
  }
}
