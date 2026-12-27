import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { supabase } from '@/services/supabase';
import { collectDeviceTelemetry } from '@/services/telemetry';
import { colors } from '@/theme/tokens';

export const BACKGROUND_LOCATION_TASK = 'nearus-background-location';

// Define at module top-level so Android/iOS can invoke it in a headless JS task.
if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK)) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
    BACKGROUND_LOCATION_TASK,
    async ({ data, error }) => {
      if (error || !supabase || !data?.locations?.length) return;
      const latest = data.locations[data.locations.length - 1];
      if (!latest?.coords) return;
      // Ignore very coarse cell-tower jumps (> 80m error) so partner map pin stays accurate.
      if (typeof latest.coords.accuracy === 'number' && latest.coords.accuracy > 80) return;
      try {
        const telemetry = await collectDeviceTelemetry();
        await supabase.rpc('upsert_my_location', {
          lat: latest.coords.latitude,
          lon: latest.coords.longitude,
          accuracy: latest.coords.accuracy,
          battery_lvl: telemetry.battery_level,
          charging: telemetry.battery_charging,
          net_type: telemetry.network_type,
          net_connected: telemetry.network_connected,
        });
      } catch {
        // Silent in background task; foreground UI surfaces stale status & permission state.
      }
    },
  );
}

export async function isBackgroundLocationRunning(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  } catch {
    return false;
  }
}

export async function startBackgroundLocationUpdates(): Promise<{ started: boolean; expoGoLimited?: boolean }> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    throw new Error('Allow location access while using the app before turning on background sharing.');
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    throw new Error('Allow "All the time" location access in device settings to share while NearUs is in the background.');
  }

  const alreadyRunning = await isBackgroundLocationRunning();
  if (alreadyRunning) return { started: true };

  try {
    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: 5_000,
      distanceInterval: 3,
      deferredUpdatesInterval: 5_000,
      showsBackgroundLocationIndicator: true,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: 'NearUs Orbit is sharing',
        notificationBody: 'Your location is shared with your paired partner. Tap to pause anytime.',
        notificationColor: colors.accent,
      },
    });
    return { started: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    // Expo Go's prebuilt Android manifest does not include FOREGROUND_SERVICE_LOCATION.
    if (/foreground service permissions were not found|not declared|expo go/i.test(msg)) {
      return { started: false, expoGoLimited: true };
    }
    throw error;
  }
}

export async function stopBackgroundLocationUpdates(): Promise<void> {
  try {
    const running = await isBackgroundLocationRunning();
    if (running) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
  } catch {
    // Task may already have been stopped by the OS.
  }
}
