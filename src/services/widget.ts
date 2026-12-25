import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { requireNativeModule } from 'expo-modules-core';

type NativeWidget = {
  update(partnerName: string, lastTouch: string, showDetails: boolean): Promise<void>;
  setShowDetails(showDetails: boolean): Promise<void>;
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

export async function getWidgetDetailsEnabled() {
  return (await SecureStore.getItemAsync(detailsKey)) === 'true';
}

export async function setWidgetDetailsEnabled(enabled: boolean) {
  await SecureStore.setItemAsync(detailsKey, String(enabled));
  const widget = getNativeWidget();
  if (widget) await widget.setShowDetails(enabled);
}
