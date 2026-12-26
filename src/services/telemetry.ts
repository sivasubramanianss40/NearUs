import * as Battery from 'expo-battery';
import * as Network from 'expo-network';

export type DeviceTelemetry = {
  battery_level: number | null;
  battery_charging: boolean | null;
  network_type: string | null;
  network_connected: boolean | null;
};

export async function collectDeviceTelemetry(): Promise<DeviceTelemetry> {
  const [power, net] = await Promise.all([
    Battery.getPowerStateAsync().catch(() => null),
    Network.getNetworkStateAsync().catch(() => null),
  ]);

  const rawLevel = power?.batteryLevel;
  const batteryLevel = typeof rawLevel === 'number' && rawLevel >= 0 && rawLevel <= 1 ? rawLevel : null;
  const batteryCharging = power?.batteryState != null && power.batteryState !== Battery.BatteryState.UNKNOWN
    ? power.batteryState === Battery.BatteryState.CHARGING || power.batteryState === Battery.BatteryState.FULL
    : null;

  return {
    battery_level: batteryLevel,
    battery_charging: batteryCharging,
    network_type: net?.type ? String(net.type).toLowerCase() : null,
    network_connected: typeof net?.isConnected === 'boolean' ? net.isConnected : null,
  };
}

export function formatTelemetry(point: {
  battery_level?: number | null;
  battery_charging?: boolean | null;
  network_type?: string | null;
  network_connected?: boolean | null;
}): string {
  const parts: string[] = [];
  if (typeof point.battery_level === 'number') {
    const pct = Math.round(point.battery_level * 100);
    parts.push(`${pct}%${point.battery_charging ? ' ⚡' : ''}`);
  }
  if (point.network_connected === false) {
    parts.push('offline');
  } else if (point.network_type && point.network_type !== 'unknown') {
    parts.push(point.network_type.toUpperCase());
  }
  return parts.join(' · ');
}
