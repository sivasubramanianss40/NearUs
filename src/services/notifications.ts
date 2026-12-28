import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { supabase } from '@/services/supabase';

const DEVICE_KEY = 'nearus.device-key';
const DEVICE_SESSION_ID = 'nearus.device-session-id';

export const NOTIFICATION_CHANNELS = {
  moments: 'moments',
  heartbeats: 'heartbeats',
  calls: 'calls',
  callsRing: 'calls_ring',
  emergency: 'emergency',
  silent: 'silent',
  quickBar: 'quick_bar',
  quickBarConfirm: 'quick_bar_confirm',
  default: 'default',
} as const;

export const NOTIFICATION_CATEGORIES = {
  heartbeat: 'heartbeat',
  moment: 'moment',
  call: 'call',
  checkin: 'checkin',
  safetyCheck: 'safety_check',
  emergency: 'emergency',
  quickBar: 'quick_bar',
} as const;

export const NOTIFICATION_ACTIONS = {
  sendHug: 'send_hug',
  replyMiss: 'reply_miss',
  replyInline: 'reply_inline',
  sendHeart: 'send_heart',
  answerCall: 'answer_call',
  declineCall: 'decline_call',
  allowCheckin: 'allow_checkin',
  declineCheckin: 'decline_checkin',
  safeYes: 'safe_yes',
  safeNo: 'safe_no',
  ackEmergency: 'ack_emergency',
  callPartner: 'call_partner',
  openSos: 'open_sos',
  quickThinking: 'quick_thinking',
  quickTrack: 'quick_track',
  quickSos: 'quick_sos',
} as const;

let presentationConfigured = false;

/**
 * Registers NearUs's custom Android channels (unique sounds + emergency DND bypass)
 * and rich interactive notification action categories (reply, hug back, answer, SOS ack).
 * Safe to call on every app boot and works cleanly in both Expo Go and standalone builds.
 */
export async function setupNotificationPresentation(): Promise<void> {
  if (presentationConfigured) return;
  presentationConfigured = true;

  if (Platform.OS === 'android') {
    const alarmAudio = {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      flags: {
        enforceAudibility: true,
        requestHardwareAudioVideoSynchronization: false,
      },
    };

    await Promise.all([
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.default, {
        name: 'NearUs',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'nearus_moment.wav',
        vibrationPattern: [0, 120, 80, 120],
        enableLights: true,
        lightColor: '#2DD4BF',
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.moments, {
        name: 'Moments & Notes',
        description: 'Private notes, morning wishes, and quiet moments from your partner.',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'nearus_moment.wav',
        vibrationPattern: [0, 110, 70, 130],
        enableLights: true,
        lightColor: '#2DD4BF',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.heartbeats, {
        name: 'Heartbeats & Touch',
        description: 'Hugs, kisses, missing you, and thinking of you taps.',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'nearus_heartbeat.wav',
        vibrationPattern: [0, 100, 140, 160],
        enableLights: true,
        lightColor: '#2DD4BF',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.calls, {
        name: 'Incoming Calls (Legacy)',
        description: 'Private voice and video calls from your partner.',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 1000, 600, 1000, 600, 1000],
        enableLights: true,
        lightColor: '#2DD4BF',
        bypassDnd: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      }),
      // Fresh channel ID so already-installed Android devices immediately switch
      // from the short chime to the system default ringtone + long repeating vibration.
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.callsRing, {
        name: 'Incoming Calls',
        description: 'Rings using your phone default ringtone for incoming NearUs voice & video calls.',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 1000, 600, 1000, 600, 1000, 600, 1000, 600, 1000],
        enableLights: true,
        lightColor: '#2DD4BF',
        enableVibrate: true,
        bypassDnd: true,
        audioAttributes: {
          usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
          contentType: Notifications.AndroidAudioContentType.SONIFICATION,
          flags: {
            enforceAudibility: true,
            requestHardwareAudioVideoSynchronization: false,
          },
        },
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.emergency, {
        name: 'Emergency SOS Alerts',
        description: 'Critical call-style emergency alerts that break through DND and mute.',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'nearus_emergency.wav',
        vibrationPattern: [0, 450, 180, 450, 180, 650],
        enableLights: true,
        lightColor: '#EF4444',
        enableVibrate: true,
        bypassDnd: true,
        audioAttributes: alarmAudio,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.silent, {
        name: 'Quiet Updates',
        description: 'Silent notifications for app updates, reminders, and non-urgent alerts.',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: null,
        enableVibrate: false,
        showBadge: false,
        enableLights: false,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.quickBar, {
        name: 'Always-on Quick Bar',
        description: 'Silent pinned shortcut bar for Thinking of you, Track & SOS.',
        importance: Notifications.AndroidImportance.LOW,
        sound: null,
        enableVibrate: false,
        showBadge: false,
        enableLights: false,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      }),
      Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.quickBarConfirm, {
        name: 'Quick Action Confirmations',
        description: 'Silent confirmation banner when a quick bar action is sent.',
        importance: Notifications.AndroidImportance.HIGH,
        sound: null,
        enableVibrate: false,
        showBadge: false,
        enableLights: false,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      }),
    ]).catch(() => undefined);
  }

  await Promise.all([
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.heartbeat, [
      {
        identifier: NOTIFICATION_ACTIONS.sendHug,
        buttonTitle: 'Hug back',
        options: { opensAppToForeground: false },
      },
      {
        identifier: NOTIFICATION_ACTIONS.replyMiss,
        buttonTitle: 'Miss you too',
        options: { opensAppToForeground: false },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.moment, [
      {
        identifier: NOTIFICATION_ACTIONS.replyInline,
        buttonTitle: 'Reply',
        textInput: {
          submitButtonTitle: 'Send',
          placeholder: 'Write a short note...',
        },
        options: { opensAppToForeground: false },
      },
      {
        identifier: NOTIFICATION_ACTIONS.sendHeart,
        buttonTitle: 'Thinking of you',
        options: { opensAppToForeground: false },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.call, [
      {
        identifier: NOTIFICATION_ACTIONS.answerCall,
        buttonTitle: 'Answer',
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTIONS.declineCall,
        buttonTitle: 'Decline',
        options: { opensAppToForeground: false, isDestructive: true },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.checkin, [
      {
        identifier: NOTIFICATION_ACTIONS.allowCheckin,
        buttonTitle: 'Allow & share',
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTIONS.declineCheckin,
        buttonTitle: 'Decline',
        options: { opensAppToForeground: false, isDestructive: true },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.safetyCheck, [
      {
        identifier: NOTIFICATION_ACTIONS.safeYes,
        buttonTitle: "Yes, I'm safe",
        options: { opensAppToForeground: false },
      },
      {
        identifier: NOTIFICATION_ACTIONS.safeNo,
        buttonTitle: 'No, need help',
        options: { opensAppToForeground: false, isDestructive: true },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.emergency, [
      {
        identifier: NOTIFICATION_ACTIONS.ackEmergency,
        buttonTitle: "I'm on it",
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTIONS.callPartner,
        buttonTitle: 'Call now',
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTIONS.openSos,
        buttonTitle: 'Open Alert',
        options: { opensAppToForeground: true, isDestructive: true },
      },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.quickBar, [
      {
        identifier: NOTIFICATION_ACTIONS.quickThinking,
        buttonTitle: 'Thinking of you',
        options: { opensAppToForeground: false },
      },
      {
        identifier: NOTIFICATION_ACTIONS.quickTrack,
        buttonTitle: 'Track',
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTIONS.quickSos,
        buttonTitle: 'SOS',
        options: { opensAppToForeground: true, isDestructive: true },
      },
    ]),
  ]).catch(() => undefined);
}

function describePushError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object') {
    const rec = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown; error?: unknown };
    const parts: string[] = [];
    if (typeof rec.message === 'string' && rec.message.trim()) parts.push(rec.message.trim());
    else if (typeof rec.error === 'string' && rec.error.trim()) parts.push(rec.error.trim());
    if (typeof rec.code === 'string' && rec.code.trim()) parts.push(`code: ${rec.code.trim()}`);
    if (typeof rec.details === 'string' && rec.details.trim()) parts.push(rec.details.trim());
    if (typeof rec.hint === 'string' && rec.hint.trim()) parts.push(rec.hint.trim());
    if (parts.length > 0) return parts.join(' — ');
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}') return json;
    } catch {
      // ignore circular error object
    }
  }
  return String(err || 'Unknown push registration error');
}

export async function registerPushDevice() {
  if (!supabase || !Device.isDevice) return false;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Set EXPO_PUBLIC_EAS_PROJECT_ID after linking the app to EAS before registering push notifications.');

  await setupNotificationPresentation();

  let permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted) permissions = await Notifications.requestPermissionsAsync();
  if (!permissions.granted) {
    await unregisterPushDevice();
    return false;
  }

  let token: string;
  try {
    const tokenRes = await Notifications.getExpoPushTokenAsync({ projectId });
    token = tokenRes.data;
  } catch (err) {
    throw new Error(`Push token failed: ${describePushError(err)}`);
  }

  const existingDeviceKey = await SecureStore.getItemAsync(DEVICE_KEY);
  const deviceKey = existingDeviceKey ?? Crypto.randomUUID();
  if (!existingDeviceKey) await SecureStore.setItemAsync(DEVICE_KEY, deviceKey);

  const label = ((Device.modelName || `${Device.osName ?? Platform.OS} device`).trim() || 'NearUs device').slice(0, 80);
  const { data: sessionId, error } = await supabase.rpc('register_device', {
    device_key: deviceKey,
    label,
    expo_token: token,
  });
  if (error) {
    throw new Error(`Device registration failed: ${describePushError(error)}`);
  }
  if (typeof sessionId === 'string') await SecureStore.setItemAsync(DEVICE_SESSION_ID, sessionId);
  return true;
}

export async function clearLocalDeviceSession() {
  await SecureStore.deleteItemAsync(DEVICE_SESSION_ID).catch(() => undefined);
}

export type PushStatus = {
  ready: boolean;
  permissionGranted: boolean;
  registered: boolean;
  reason?: string;
};

export async function getPushRegistrationStatus(): Promise<PushStatus> {
  if (!Device.isDevice) {
    return { ready: false, permissionGranted: false, registered: false, reason: 'Physical phone required for push' };
  }
  const [perm, sessionId] = await Promise.all([
    Notifications.getPermissionsAsync().catch(() => null),
    SecureStore.getItemAsync(DEVICE_SESSION_ID).catch(() => null),
  ]);
  const permissionGranted = perm?.granted === true;
  if (!permissionGranted) {
    return { ready: false, permissionGranted: false, registered: false, reason: 'Notification permission is off' };
  }
  if (!sessionId) {
    return { ready: false, permissionGranted: true, registered: false, reason: 'Tap to register this device' };
  }
  // Verify the session is actually active (not revoked) on Supabase so Settings never reports a false green status.
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('device_sessions')
        .select('id,revoked_at,push_token')
        .eq('id', sessionId)
        .maybeSingle();
      if (!error) {
        if (!data || data.revoked_at !== null || !data.push_token) {
          await SecureStore.deleteItemAsync(DEVICE_SESSION_ID).catch(() => undefined);
          return {
            ready: false,
            permissionGranted: true,
            registered: false,
            reason: 'Device not active on server — tap to re-register',
          };
        }
      }
    } catch {
      // Offline: fall back to local session existence.
    }
  }
  return { ready: true, permissionGranted: true, registered: true };
}

export async function sendLocalTestNotification(kind: 'moment' | 'emergency' = 'moment'): Promise<void> {
  await setupNotificationPresentation();
  const isEmergency = kind === 'emergency';
  await Notifications.scheduleNotificationAsync({
    content: {
      title: isEmergency ? 'NearUs SOS test alert' : 'Warm hug from NearUs',
      body: isEmergency
        ? 'Testing your emergency alert sound & lockscreen banner.'
        : 'Testing your custom NearUs notification sound & quick actions.',
      sound: isEmergency ? 'nearus_emergency.wav' : 'nearus_moment.wav',
      categoryIdentifier: isEmergency ? NOTIFICATION_CATEGORIES.emergency : NOTIFICATION_CATEGORIES.heartbeat,
      data: { kind: isEmergency ? 'emergency' : 'heartbeat' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 2,
      channelId: isEmergency ? NOTIFICATION_CHANNELS.emergency : NOTIFICATION_CHANNELS.moments,
    },
  });
}

export async function unregisterPushDevice() {
  if (!supabase) return;
  const sessionId = await SecureStore.getItemAsync(DEVICE_SESSION_ID);
  if (!sessionId) return;
  const { error } = await supabase.rpc('revoke_device', { device_session_id: sessionId });
  if (error) {
    if (/not found|invalid|sign in/i.test(error.message)) {
      await clearLocalDeviceSession();
      return;
    }
    throw error;
  }
  if ((await SecureStore.getItemAsync(DEVICE_SESSION_ID)) === sessionId) {
    await clearLocalDeviceSession();
  }
}

export async function dispatchEmergencyNotification(eventId: string) {
  return dispatchNotification('emergency', eventId);
}

export async function dispatchCallNotification(callId: string) {
  return dispatchNotification('call', callId);
}

export async function dispatchSafetyCheck(sessionId: string) {
  return dispatchNotification('safety_check', sessionId);
}

export async function dispatchSafetyReply(sessionId: string, isSafe: boolean) {
  return dispatchNotification(isSafe ? 'safety_yes' : 'safety_no', sessionId);
}

export async function dispatchLocationRequest(coupleId: string) {
  return dispatchNotification('location_request', coupleId);
}

async function dispatchNotification(
  kind: 'emergency' | 'call' | 'safety_check' | 'safety_yes' | 'safety_no' | 'location_request',
  eventId: string,
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.functions.invoke('dispatch-notification', {
    body: { kind, event_id: eventId },
  });
  if (error) {
    // Surface the real JSON { error } body from Supabase FunctionsHttpError
    // instead of the generic "Edge Function returned a non-2xx status code".
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof (ctx as Response).clone === 'function') {
      let serverMsg: string | null = null;
      try {
        const body = await (ctx as Response).clone().json() as { error?: unknown; message?: unknown };
        serverMsg = typeof body?.error === 'string'
          ? body.error
          : typeof body?.message === 'string'
            ? body.message
            : null;
      } catch {
        serverMsg = null;
      }
      if (serverMsg) throw new Error(serverMsg);
    }
    throw error;
  }
  return data as { sent?: number; failed?: number; suppressed?: string };
}
