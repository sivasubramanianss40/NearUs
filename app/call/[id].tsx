import { useEffect } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { openCallOverlay } from '@/services/callOverlay';
import { colors } from '@/theme/tokens';

/**
 * Deep-link / legacy route shim for /call/[id].
 * Immediately opens the direct CallOverlay in RootLayout and exits this Stack route
 * so react-native-screens never renders an empty #09100F ScreenFragment for calls.
 */
export default function CallRouteShim() {
  const { id, facing } = useLocalSearchParams<{ id?: string; facing?: string }>();
  const callId = typeof id === 'string' ? id : '';
  const initialFacing: 'front' | 'back' | undefined = facing === 'back' ? 'back' : facing === 'front' ? 'front' : undefined;

  useEffect(() => {
    if (callId) {
      openCallOverlay(callId, initialFacing);
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [callId, initialFacing]);

  return <View style={{ flex: 1, backgroundColor: colors.background }} />;
}
