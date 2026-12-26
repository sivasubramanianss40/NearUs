import { useEffect } from 'react';
import { AppState } from 'react-native';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { colors } from '@/theme/tokens';
import { AppAlertHost } from '@/components/AppAlertHost';
import { Alert } from '@/services/alert';
import * as Notifications from 'expo-notifications';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export default function RootLayout() {
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response: Notifications.NotificationResponse) => {
      const kind = response.notification.request.content.data?.kind;
      if (kind === 'emergency') router.push('/emergency');
      else if (kind === 'heartbeat') router.push('/(tabs)');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let active = true;
    let checking = false;
    let lastCheckAt = 0;
    const checkForUpdate = async () => {
      if (!Updates.isEnabled || checking || Date.now() - lastCheckAt < 15 * 60 * 1000) return;
      checking = true;
      lastCheckAt = Date.now();
      try {
        const result = await Updates.checkForUpdateAsync();
        if (!active || !result.isAvailable) return;
        const downloaded = await Updates.fetchUpdateAsync();
        if (!active || !downloaded.isNew) return;
        Alert.alert('A NearUs update is ready', 'The update has downloaded. Restart NearUs now to start using the latest version.', [
          { text: 'Later', style: 'cancel' },
          { text: 'Restart now', onPress: () => { void Updates.reloadAsync().catch((error: unknown) => console.warn('NearUs update reload failed', error)); } },
        ]);
      } catch (error) {
        console.warn('NearUs update check failed', error);
      } finally {
        checking = false;
      }
    };
    void checkForUpdate();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkForUpdate();
    });
    return () => { active = false; subscription.remove(); };
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background }, animation: 'fade_from_bottom', animationDuration: 220 }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="join" />
        <Stack.Screen name="widget-heartbeat" options={{ presentation: 'modal' }} />
        <Stack.Screen name="emergency/index" options={{ presentation: 'modal' }} />
      </Stack>
      <AppAlertHost />
    </>
  );
}
