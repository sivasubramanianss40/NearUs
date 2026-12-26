import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

export type SafetyTimerState = {
  endsAt: number;
  durationMinutes: number;
  notificationId: string | null;
};

const STORAGE_KEY = 'nearus.safety-timer';

export async function loadSafetyTimer(): Promise<SafetyTimerState | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SafetyTimerState>;
    if (typeof parsed.endsAt !== 'number' || typeof parsed.durationMinutes !== 'number') return null;
    return {
      endsAt: parsed.endsAt,
      durationMinutes: parsed.durationMinutes,
      notificationId: typeof parsed.notificationId === 'string' ? parsed.notificationId : null,
    };
  } catch {
    return null;
  }
}

export async function startSafetyTimer(durationMinutes: number): Promise<SafetyTimerState> {
  await clearSafetyTimer();
  const safeMins = Math.max(1, Math.min(240, Math.round(durationMinutes)));
  const endsAt = Date.now() + safeMins * 60_000;
  let notificationId: string | null = null;

  try {
    notificationId = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'NearUs safety check-in',
        body: 'Your check-in timer is up. Open NearUs to tap “I’m safe” or send an alert.',
        sound: 'default',
        priority: Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: safeMins * 60,
        repeats: false,
      },
    });
  } catch {
    // Local notification scheduling is best-effort if permissions are denied.
  }

  const state: SafetyTimerState = { endsAt, durationMinutes: safeMins, notificationId };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch(() => undefined);
  return state;
}

export async function extendSafetyTimer(extraMinutes = 15): Promise<SafetyTimerState | null> {
  const current = await loadSafetyTimer();
  if (!current) return null;
  const remainingMins = Math.max(1, Math.ceil((current.endsAt - Date.now()) / 60_000));
  return startSafetyTimer(Math.min(240, remainingMins + extraMinutes));
}

export async function clearSafetyTimer(): Promise<void> {
  const current = await loadSafetyTimer();
  if (current?.notificationId) {
    await Notifications.cancelScheduledNotificationAsync(current.notificationId).catch(() => undefined);
  }
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
