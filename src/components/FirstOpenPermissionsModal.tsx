import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Camera } from 'expo-camera';
import { registerPushDevice } from '@/services/notifications';

const ONBOARDING_DONE_KEY = 'nearus.permissions.onboarding_done_v1';

type Props = {
  ready: boolean;
};

async function requestPermissionSafely(
  check: () => Promise<{ granted: boolean }>,
  request: () => Promise<{ granted: boolean }>,
): Promise<boolean> {
  try {
    const current = await check();
    if (current.granted) return true;
    const result = await request();
    return Boolean(result.granted);
  } catch {
    return false;
  }
}

/**
 * Headless first-open permission requester.
 * Renders no custom UI — on the first launch after sign-in it directly
 * triggers the native OS permission dialogs sequentially so Android handles
 * every prompt itself. Never runs while Protect my love disguise is active.
 */
export function FirstOpenPermissionsModal({ ready }: Props) {
  const startedRef = useRef(false);

  useEffect(() => {
    if (!ready || startedRef.current) return;
    let active = true;

    const timer = setTimeout(() => {
      if (!active || startedRef.current) return;
      void (async () => {
        const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY).catch(() => null);
        if (!active || done === 'true' || startedRef.current) return;

        startedRef.current = true;
        await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true').catch(() => undefined);

        // 1. Notifications (+ register push token when granted)
        const notifGranted = await requestPermissionSafely(
          () => Notifications.getPermissionsAsync(),
          () => Notifications.requestPermissionsAsync(),
        );
        if (notifGranted) {
          void registerPushDevice().catch(() => undefined);
        }
        if (!active) return;

        // 2. Camera
        await requestPermissionSafely(
          () => Camera.getCameraPermissionsAsync(),
          () => Camera.requestCameraPermissionsAsync(),
        );
        if (!active) return;

        // 3. Microphone (speaker routing is granted alongside audio on Android)
        await requestPermissionSafely(
          () => Camera.getMicrophonePermissionsAsync(),
          () => Camera.requestMicrophonePermissionsAsync(),
        );
        if (!active) return;

        // 4. Photos / storage
        await requestPermissionSafely(
          () => ImagePicker.getMediaLibraryPermissionsAsync(),
          () => ImagePicker.requestMediaLibraryPermissionsAsync(),
        );
        if (!active) return;

        // 5. Location
        await requestPermissionSafely(
          () => Location.getForegroundPermissionsAsync(),
          () => Location.requestForegroundPermissionsAsync(),
        );
      })();
    }, 350);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ready]);

  return null;
}
