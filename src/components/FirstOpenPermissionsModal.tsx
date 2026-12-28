import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Camera } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { registerPushDevice } from '@/services/notifications';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily } from '@/theme/tokens';

const ONBOARDING_DONE_KEY = 'nearus.permissions.onboarding_done_v1';

type PermKey = 'notifications' | 'camera' | 'microphone' | 'photos' | 'location';

type PermState = Record<PermKey, boolean>;

const PERM_ITEMS: {
  key: PermKey;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  desc: string;
}[] = [
  {
    key: 'notifications',
    icon: 'notifications-outline',
    title: 'Notifications',
    desc: 'Notes, hugs, calls, SOS alerts & bedtime check-ins.',
  },
  {
    key: 'camera',
    icon: 'videocam-outline',
    title: 'Camera',
    desc: 'Video calls, QR pairing & one-way camera check-ins.',
  },
  {
    key: 'microphone',
    icon: 'mic-outline',
    title: 'Microphone & speaker',
    desc: 'Voice/video calls, audio check-ins & speaker routing.',
  },
  {
    key: 'photos',
    icon: 'images-outline',
    title: 'Photos & storage',
    desc: 'Save and share Memories photos & profile pictures.',
  },
  {
    key: 'location',
    icon: 'location-outline',
    title: 'Location',
    desc: 'Orbit live map & Emergency SOS location sharing.',
  },
];

type Props = {
  ready: boolean;
};

/**
 * Shown once on first open after signing in so both partners can enable
 * notifications, camera, mic/speaker, photos/storage, and location in one tap.
 * Never blocks app usage and respects Skip for now.
 */
export function FirstOpenPermissionsModal({ ready }: Props) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [granted, setGranted] = useState<PermState>({
    notifications: false,
    camera: false,
    microphone: false,
    photos: false,
    location: false,
  });

  const checkAll = useCallback(async (): Promise<PermState> => {
    const [notif, cam, mic, media, loc] = await Promise.all([
      Notifications.getPermissionsAsync().catch(() => null),
      Camera.getCameraPermissionsAsync().catch(() => null),
      Camera.getMicrophonePermissionsAsync().catch(() => null),
      ImagePicker.getMediaLibraryPermissionsAsync().catch(() => null),
      Location.getForegroundPermissionsAsync().catch(() => null),
    ]);
    const next: PermState = {
      notifications: Boolean(notif?.granted),
      camera: Boolean(cam?.granted),
      microphone: Boolean(mic?.granted),
      photos: Boolean(media?.granted),
      location: Boolean(loc?.granted),
    };
    setGranted(next);
    return next;
  }, []);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    void (async () => {
      const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY).catch(() => null);
      if (!active || done === 'true') return;
      const status = await checkAll();
      if (!active) return;
      const allGranted = Object.values(status).every(Boolean);
      if (allGranted) {
        await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true').catch(() => undefined);
        return;
      }
      setVisible(true);
    })();
    return () => { active = false; };
  }, [ready, checkAll]);

  const finish = useCallback(async () => {
    await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true').catch(() => undefined);
    setVisible(false);
  }, []);

  const requestOne = useCallback(async (key: PermKey): Promise<boolean> => {
    try {
      if (key === 'notifications') {
        const res = await Notifications.requestPermissionsAsync();
        if (res.granted) {
          void registerPushDevice().catch(() => undefined);
        }
        return Boolean(res.granted);
      }
      if (key === 'camera') {
        const res = await Camera.requestCameraPermissionsAsync();
        return Boolean(res.granted);
      }
      if (key === 'microphone') {
        const res = await Camera.requestMicrophonePermissionsAsync();
        return Boolean(res.granted);
      }
      if (key === 'photos') {
        const res = await ImagePicker.requestMediaLibraryPermissionsAsync();
        return Boolean(res.granted);
      }
      if (key === 'location') {
        const res = await Location.requestForegroundPermissionsAsync();
        return Boolean(res.granted);
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const handleAllowSingle = async (key: PermKey) => {
    if (busy) return;
    tapHaptic();
    setBusy(true);
    try {
      const ok = await requestOne(key);
      setGranted((prev) => ({ ...prev, [key]: ok }));
      if (ok) successHaptic();
    } finally {
      setBusy(false);
    }
  };

  const handleAllowAll = async () => {
    if (busy) return;
    tapHaptic();
    setBusy(true);
    try {
      const next: PermState = { ...granted };
      for (const item of PERM_ITEMS) {
        if (!next[item.key]) {
          const ok = await requestOne(item.key);
          next[item.key] = ok;
          setGranted({ ...next });
        }
      }
      successHaptic();
      await finish();
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  const grantedCount = Object.values(granted).filter(Boolean).length;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => { if (!busy) void finish(); }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.iconCircle}>
              <Ionicons name="shield-checkmark-outline" size={20} color={colors.accent} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.kicker}>FIRST-TIME SETUP</Text>
              <Text style={styles.title}>Turn on essentials</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip setup"
              disabled={busy}
              onPress={() => void finish()}
              hitSlop={8}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={18} color={colors.textMuted} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            Allow these once on both phones so calls, notes, Memories, Orbit, and emergency alerts work smoothly. ({grantedCount}/{PERM_ITEMS.length} ready)
          </Text>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {PERM_ITEMS.map((item, idx) => {
              const ok = granted[item.key];
              return (
                <View key={item.key} style={[styles.row, idx === PERM_ITEMS.length - 1 && styles.noBorder]}>
                  <View style={[styles.rowIcon, ok && styles.rowIconOk]}>
                    <Ionicons
                      name={ok ? 'checkmark' : item.icon}
                      size={17}
                      color={ok ? colors.accent : colors.textMuted}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>{item.title}</Text>
                    <Text style={styles.rowDesc}>{item.desc}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || ok}
                    onPress={() => void handleAllowSingle(item.key)}
                    style={[styles.pill, ok && styles.pillOk]}
                  >
                    <Text style={[styles.pillText, ok && styles.pillTextOk]}>
                      {ok ? 'On' : 'Allow'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.actions}>
            <ScalePressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void finish()}
              containerStyle={styles.flex}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryText}>Not now</Text>
            </ScalePressable>
            <ScalePressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleAllowAll()}
              containerStyle={styles.flexWide}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryText}>{busy ? 'Setting up…' : 'Allow all'}</Text>
            </ScalePressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: 20,
    gap: 14,
    maxHeight: '84%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.30)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1, minWidth: 0 },
  flexWide: { flex: 1.5, minWidth: 0 },
  kicker: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13.5,
    lineHeight: 19,
  },
  list: {
    backgroundColor: colors.surfaceDark,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  noBorder: {
    borderBottomWidth: 0,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconOk: {
    backgroundColor: colors.accentSoft,
  },
  rowTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  rowDesc: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  pillOk: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.34)',
  },
  pillText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  pillTextOk: {
    color: colors.accent,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
  primaryBtn: {
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 14.5,
    fontWeight: '700',
  },
});
