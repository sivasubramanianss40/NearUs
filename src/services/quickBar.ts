import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  setupNotificationPresentation,
} from '@/services/notifications';
import { readCachedAccount } from '@/services/sessionCache';
import {
  DISCREET_NOTIFICATION_BODY,
  DISCREET_NOTIFICATION_TITLE,
  isProtectMyLoveEnabledSync,
} from '@/services/protectMyLove';

const QUICK_BAR_KEY = 'nearus.settings.quick-bar-enabled';
export const QUICK_BAR_NOTIFICATION_ID = 'nearus-always-on-quick-bar';
const QUICK_BAR_CONFIRM_ID = 'nearus-quick-bar-confirm';
const DEFAULT_BODY = 'Tap an action below — Thinking of you, Track, or SOS.';

type NativeQuickBarModule = {
  setQuickBar?: (enabled: boolean, partnerName: string, body: string) => Promise<void>;
  updateQuickBarBody?: (partnerName: string, body: string) => Promise<void>;
  showQuickBarConfirmation?: (title: string, body: string) => Promise<void>;
  addListener?: (eventName: string, listener: (event: { action?: string }) => void) => { remove: () => void };
};

let cachedNative: NativeQuickBarModule | null | undefined;

function getNativeQuickBar(): NativeQuickBarModule | null {
  if (Platform.OS !== 'android') return null;
  if (cachedNative !== undefined) return cachedNative;
  try {
    const mod = requireNativeModule<NativeQuickBarModule>('NearUsWidget');
    cachedNative = typeof mod.setQuickBar === 'function' ? mod : null;
  } catch {
    cachedNative = null;
  }
  return cachedNative;
}

/** True when running on an Android build containing the native auto-repost quick bar. */
export function isNativeQuickBarAvailable(): boolean {
  return getNativeQuickBar() !== null;
}

/**
 * Listens for silent background button presses from the native pinned quick bar
 * (Thinking of you / SOS). Returns a cleanup unsubscribe function.
 */
export function subscribeNativeQuickBarActions(handler: (action: 'thinking_of_you' | 'sos') => void): () => void {
  const mod = getNativeQuickBar();
  if (!mod || typeof mod.addListener !== 'function') return () => {};
  try {
    const sub = mod.addListener('onQuickBarAction', (event) => {
      if (event?.action === 'thinking_of_you' || event?.action === 'sos') {
        handler(event.action);
      }
    });
    return () => {
      try { sub.remove(); } catch { /* noop */ }
    };
  } catch {
    return () => {};
  }
}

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
  const nameForBar = partnerFirst !== 'your partner' ? partnerFirst : '';
  const body = statusOverride ?? DEFAULT_BODY;

  const native = getNativeQuickBar();
  if (native?.setQuickBar) {
    // Clear any older JS-posted quick bar so only the native auto-repost bar shows.
    await Notifications.dismissNotificationAsync(QUICK_BAR_NOTIFICATION_ID).catch(() => undefined);
    await native.setQuickBar(true, nameForBar, body);
    return true;
  }

  // Fallback for older APKs (via OTA) without the native auto-repost receiver.
  const title = nameForBar ? `NearUs · ${nameForBar}` : 'NearUs Quick Bar';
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

  const isEmergencyMsg = /\bSOS\b|emergency/i.test(`${title} ${body}`);
  const finalTitle = isProtectMyLoveEnabledSync() && !isEmergencyMsg ? DISCREET_NOTIFICATION_TITLE : title;
  const finalBody = isProtectMyLoveEnabledSync() && !isEmergencyMsg ? DISCREET_NOTIFICATION_BODY : body;

  const native = getNativeQuickBar();
  if (native?.showQuickBarConfirmation) {
    await native.showQuickBarConfirmation(finalTitle, finalBody).catch(() => undefined);
    return;
  }

  await Notifications.scheduleNotificationAsync({
    identifier: QUICK_BAR_CONFIRM_ID,
    content: {
      title: finalTitle,
      body: finalBody,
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

  setTimeout(() => {
    void Notifications.dismissNotificationAsync(QUICK_BAR_CONFIRM_ID).catch(() => undefined);
  }, 4000);
}

export async function hideQuickBarNotification(): Promise<void> {
  const native = getNativeQuickBar();
  if (native?.setQuickBar) {
    await native.setQuickBar(false, '', '').catch(() => undefined);
  }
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
  if (!enabled) {
    const native = getNativeQuickBar();
    if (native?.setQuickBar) await native.setQuickBar(false, '', '').catch(() => undefined);
    return;
  }
  await showQuickBarNotification().catch(() => undefined);
}
