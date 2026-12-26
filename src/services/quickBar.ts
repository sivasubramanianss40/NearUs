import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  setupNotificationPresentation,
} from '@/services/notifications';
import { readCachedAccount } from '@/services/sessionCache';

const QUICK_BAR_KEY = 'nearus.settings.quick-bar-enabled';
export const QUICK_BAR_NOTIFICATION_ID = 'nearus-always-on-quick-bar';

export async function getQuickBarEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(QUICK_BAR_KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function showQuickBarNotification(statusOverride?: string): Promise<boolean> {
  await setupNotificationPresentation();
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return false;

  const cached = await readCachedAccount().catch(() => null);
  const partnerFirst = cached?.partnerName?.trim().split(' ')[0];
  const title = partnerFirst ? `NearUs · ${partnerFirst}` : 'NearUs Quick Bar';
  const body =
    statusOverride ??
    'Tap an action below — Thinking of you, Track, or SOS.';

  await Notifications.dismissNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);

  await Notifications.scheduleNotificationAsync({
    identifier: QUICK_BAR_NOTIFICATION_ID,
    content: {
      title,
      body,
      categoryIdentifier: NOTIFICATION_CATEGORIES.quickBar,
      sticky: true,
      autoDismiss: false,
      sound: false,
      priority: Notifications.AndroidNotificationPriority.LOW,
      data: { kind: 'quick_bar' },
      ...(Platform.OS === 'android' ? { color: '#2DD4BF' } : {}),
    },
    trigger:
      Platform.OS === 'android'
        ? { channelId: NOTIFICATION_CHANNELS.quickBar }
        : null,
  });

  return true;
}

export async function hideQuickBarNotification(): Promise<void> {
  await Notifications.dismissNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);
  await Notifications.cancelScheduledNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);
}

/**
 * Turns the persistent quick-action notification bar ON or OFF.
 * Requests notification permission when enabling.
 */
export async function setQuickBarEnabled(enabled: boolean): Promise<{ ok: boolean; reason?: string }> {
  if (!enabled) {
    await AsyncStorage.setItem(QUICK_BAR_KEY, 'false').catch(() => undefined);
    await hideQuickBarNotification();
    return { ok: true };
  }

  await setupNotificationPresentation();
  let perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) {
    perm = await Notifications.requestPermissionsAsync().catch(() => null);
  }
  if (!perm?.granted) {
    await AsyncStorage.setItem(QUICK_BAR_KEY, 'false').catch(() => undefined);
    return { ok: false, reason: 'Allow notification permission first to pin the quick bar.' };
  }

  await AsyncStorage.setItem(QUICK_BAR_KEY, 'true').catch(() => undefined);
  const shown = await showQuickBarNotification();
  return shown
    ? { ok: true }
    : { ok: false, reason: 'Could not pin the quick bar notification on this device.' };
}

/** Keeps the pinned quick-action bar alive on app boot / foreground when enabled. */
export async function syncQuickBarNotification(): Promise<void> {
  const enabled = await getQuickBarEnabled();
  if (!enabled) return;
  await showQuickBarNotification().catch(() => undefined);
}
