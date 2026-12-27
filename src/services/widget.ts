import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { requireNativeModule } from 'expo';

type NativeWidget = {
  update(partnerName: string, lastTouch: string, showDetails: boolean): Promise<void>;
  updateOrbit?: (distanceText: string, updatedText: string, togetherText: string, showDetails: boolean) => Promise<void>;
  updateLastMet?: (label: string, meetCountText: string, currentlyTogether: boolean, showDetails: boolean) => Promise<void>;
  updateEmergency?: (statusText: string) => Promise<void>;
  setShowDetails(showDetails: boolean): Promise<void>;
  clear?: () => Promise<void>;
  syncAuth?: (supabaseUrl: string, anonKey: string, accessToken: string, partnerName: string) => Promise<void>;
  syncRefreshToken?: (refreshToken: string) => Promise<void>;
};

const detailsKey = 'nearus.widget.show-details';
let nativeWidget: NativeWidget | null | undefined;

function getNativeWidget() {
  if (Platform.OS !== 'android') return null;
  if (nativeWidget !== undefined) return nativeWidget;
  try { nativeWidget = requireNativeModule<NativeWidget>('NearUsWidget'); }
  catch { nativeWidget = null; }
  return nativeWidget;
}

export async function updateNearUsWidget(partnerName: string, lastTouch: string) {
  const widget = getNativeWidget();
  if (!widget) return;
  const showDetails = (await SecureStore.getItemAsync(detailsKey)) === 'true';
  await widget.update(partnerName, lastTouch, showDetails);
}

export async function updateNearUsOrbitWidget(distanceText: string, updatedText: string, togetherText: string) {
  const widget = getNativeWidget();
  if (!widget || typeof widget.updateOrbit !== 'function') return;
  const showDetails = (await SecureStore.getItemAsync(detailsKey)) === 'true';
  await widget.updateOrbit(distanceText, updatedText, togetherText, showDetails);
}

export async function updateNearUsLastMetWidget(label: string, meetCountText: string, currentlyTogether: boolean) {
  const widget = getNativeWidget();
  if (!widget || typeof widget.updateLastMet !== 'function') return;
  const showDetails = (await SecureStore.getItemAsync(detailsKey)) === 'true';
  await widget.updateLastMet(label, meetCountText, currentlyTogether, showDetails);
}

export async function updateNearUsEmergencyWidget(statusText: string) {
  const widget = getNativeWidget();
  if (!widget || typeof widget.updateEmergency !== 'function') return;
  await widget.updateEmergency(statusText);
}

export async function syncWidgetAuth(
  accessToken: string | null,
  partnerName?: string | null,
  refreshToken?: string | null,
) {
  const widget = getNativeWidget();
  if (!widget || typeof widget.syncAuth !== 'function') return;
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  if (!accessToken || !supabaseUrl || !anonKey) {
    await widget.syncAuth('', '', '', '').catch(() => undefined);
    if (typeof widget.syncRefreshToken === 'function') {
      await widget.syncRefreshToken('').catch(() => undefined);
    }
    return;
  }
  await widget.syncAuth(supabaseUrl, anonKey, accessToken, partnerName ?? '').catch(() => undefined);
  if (typeof widget.syncRefreshToken === 'function') {
    await widget.syncRefreshToken(refreshToken ?? '').catch(() => undefined);
  }
}

export async function clearNearUsWidget() {
  await SecureStore.setItemAsync(detailsKey, 'false');
  const widget = getNativeWidget();
  if (!widget) return;
  if (typeof widget.clear === 'function') await widget.clear();
  else await widget.update('', '', false);
}

export async function getWidgetDetailsEnabled() {
  return (await SecureStore.getItemAsync(detailsKey)) === 'true';
}

export async function setWidgetDetailsEnabled(enabled: boolean) {
  await SecureStore.setItemAsync(detailsKey, String(enabled));
  const widget = getNativeWidget();
  if (widget) await widget.setShowDetails(enabled);
}
