import { Linking, Platform, Vibration } from 'react-native';
import { requireNativeModule } from 'expo';

type NativeAlarmModule = {
  playEmergencyAlarm?: () => Promise<void>;
  stopEmergencyAlarm?: () => Promise<void>;
  isDndBypassGranted?: () => Promise<boolean>;
  openEmergencyAlertSettings?: () => Promise<void>;
  openDndPolicySettings?: () => Promise<void>;
};

let nativeMod: NativeAlarmModule | null | undefined;
let alarmActive = false;

function getNativeModule(): NativeAlarmModule | null {
  if (Platform.OS !== 'android') return null;
  if (nativeMod !== undefined) return nativeMod;
  try {
    nativeMod = requireNativeModule<NativeAlarmModule>('NearUsWidget');
  } catch {
    nativeMod = null;
  }
  return nativeMod;
}

/**
 * Starts the looping emergency alert vibration + native Android alarm-stream siren.
 * In standalone Android builds, AudioAttributes.USAGE_ALARM plays nearus_emergency.wav
 * directly over Silent / Mute / DND when DND Override is enabled.
 */
export function startEmergencyAlarmLoop(): void {
  if (alarmActive) return;
  alarmActive = true;
  try {
    // Urgent rescue cadence vibration loop on Android/iOS (works in Expo Go too).
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 420, 180, 420, 180, 620, 700], true);
    } else {
      Vibration.vibrate([0, 500, 350], true);
    }
  } catch {
    // Ignore vibration errors on devices without motors.
  }

  const mod = getNativeModule();
  if (mod && typeof mod.playEmergencyAlarm === 'function') {
    void mod.playEmergencyAlarm().catch(() => undefined);
  }
}

export function stopEmergencyAlarmLoop(): void {
  alarmActive = false;
  try {
    Vibration.cancel();
  } catch {
    // Ignore cancel errors.
  }
  const mod = getNativeModule();
  if (mod && typeof mod.stopEmergencyAlarm === 'function') {
    void mod.stopEmergencyAlarm().catch(() => undefined);
  }
}

export async function isEmergencyDndBypassGranted(): Promise<boolean | null> {
  const mod = getNativeModule();
  if (!mod || typeof mod.isDndBypassGranted !== 'function') return null;
  try {
    return await mod.isDndBypassGranted();
  } catch {
    return null;
  }
}

export async function openEmergencyChannelSettings(): Promise<void> {
  const mod = getNativeModule();
  if (mod && typeof mod.openEmergencyAlertSettings === 'function') {
    try {
      await mod.openEmergencyAlertSettings();
      return;
    } catch {
      // Fall back to app settings below.
    }
  }
  await Linking.openSettings().catch(() => undefined);
}

export async function openDndAccessSettings(): Promise<void> {
  const mod = getNativeModule();
  if (mod && typeof mod.openDndPolicySettings === 'function') {
    try {
      await mod.openDndPolicySettings();
      return;
    } catch {
      // Fall back to app settings below.
    }
  }
  await Linking.openSettings().catch(() => undefined);
}
