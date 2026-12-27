import { Platform, Vibration } from 'react-native';
import * as Haptics from 'expo-haptics';

export function tapHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}

/** Light, warm positive haptic when a moment/note is confirmed delivered. */
export function successHaptic() {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

export function warningHaptic() {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
}

/**
 * Distinct, heavier double-buzz error haptic when a send fails or isn't delivered —
 * clearly distinguishable from `successHaptic()` even without looking at the screen.
 */
export function errorHaptic() {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
  if (Platform.OS === 'android') {
    try {
      Vibration.vibrate([0, 65, 55, 110]);
    } catch {
      // Ignore on devices without vibration motor.
    }
  }
}
