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
const QUICK_BAR_CONFIRM_ID = 'nearus-quick-bar-confirm';

export async function getQuickBarEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(QUICK_BAR_KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function getPartnerFirstName(): Promise<string> {
  const cached = await readCachedAccount().catch(() => null);
  const first = cached?.partnerName?.trim().split(' ')[0];
  return first && first.length > 0 ? first : 'your partner';
}

export async function showQuickBarNotification(statusOverride?: string): Promise<boolean> {
  await setupNotificationPresentation();
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return false;

  const partnerFirst = await getPartnerFirstName();
  const title = partnerFirst !== 'your partner' ? `NearUs · ${partnerFirst}` : 'NearUs Quick Bar';
  const body =
    statusOverride ??
    'Tap an action below — Thinking of you, Track, or SOS.';

  // Schedule directly with the same identifier so Android updates the ongoing
  // notification in place without removing or flickering it.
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

/**
 * Posts a brief, silent heads-up confirmation banner so the user sees
 * immediately who received their quick-bar action even if the shade collapsed.
 */
export async function showQuickBarConfirmation(title: string, body: string): Promise<void> {
  await setupNotificationPresentation();
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  if (!perm?.granted) return;

  await Notifications.scheduleNotificationAsync({
    identifier: QUICK_BAR_CONFIRM_ID,
    content: {
      title,
      body,
      sound: false,
      sticky: false,
      autoDismiss: true,
      priority: Notifications.AndroidNotificationPriority.HIGH,
      data: { kind: 'quick_bar_confirm' },
      ...(Platform.OS === 'android' ? { color: '#2DD4BF' } : {}),
    },
    trigger:
      Platform.OS === 'android'
        ? { channelId: NOTIFICATION_CHANNELS.quickBarConfirm }
        : null,
  }).catch(() => undefined);

  // Auto-clear the transient confirmation after 4 seconds (never touches the pinned bar).
  setTimeout(() => {
    void Notifications.dismissNotificationAsync(QUICK_BAR_CONFIRM_ID).catch(() => undefined);
  }, 4000);
}

export async function hideQuickBarNotification(): Promise<void> {
  await Notifications.dismissNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);
  await Notifications.cancelScheduledNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);
  await Notifications.dismissNotificationAsync(QUICK_BAR_CONFIRM_ID).catch(() => undefined);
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
