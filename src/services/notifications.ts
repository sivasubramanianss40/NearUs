import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { supabase } from '@/services/supabase';

const DEVICE_KEY = 'nearus.device-key';
const DEVICE_SESSION_ID = 'nearus.device-session-id';

export async function registerPushDevice() {
  if (!supabase || !Device.isDevice) return false;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Set EXPO_PUBLIC_EAS_PROJECT_ID after linking the app to EAS before registering push notifications.');

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'NearUs',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    });
  }

  let permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted) permissions = await Notifications.requestPermissionsAsync();
  if (!permissions.granted) {
    await unregisterPushDevice();
    return false;
  }

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  const existingDeviceKey = await SecureStore.getItemAsync(DEVICE_KEY);
  const deviceKey = existingDeviceKey ?? Crypto.randomUUID();
  if (!existingDeviceKey) await SecureStore.setItemAsync(DEVICE_KEY, deviceKey);

  const label = (Device.modelName || `${Device.osName ?? Platform.OS} device`).slice(0, 80);
  const { data: sessionId, error } = await supabase.rpc('register_device', {
    device_key: deviceKey,
    label,
    expo_token: token,
  });
  if (error) throw error;
  if (typeof sessionId === 'string') await SecureStore.setItemAsync(DEVICE_SESSION_ID, sessionId);
  return true;
}

export async function unregisterPushDevice() {
  if (!supabase) return;
  const sessionId = await SecureStore.getItemAsync(DEVICE_SESSION_ID);
  if (!sessionId) return;
  const { error } = await supabase.rpc('revoke_device', { device_session_id: sessionId });
  if (error) throw error;
  if (await SecureStore.getItemAsync(DEVICE_SESSION_ID) === sessionId) await SecureStore.deleteItemAsync(DEVICE_SESSION_ID);
}

export async function dispatchEmergencyNotification(eventId: string) {
  return dispatchNotification('emergency', eventId);
}

async function dispatchNotification(kind: 'emergency', eventId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.functions.invoke('dispatch-notification', {
    body: { kind, event_id: eventId },
  });
  if (error) throw error;
  return data as { sent?: number; suppressed?: string };
}
