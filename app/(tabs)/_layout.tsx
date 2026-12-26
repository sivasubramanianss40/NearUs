import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Tabs, router, usePathname, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { NavIcon, type NavIconName } from '@/components/ui/NavIcon';
import { sendHeartbeat } from '@/services/pairing';
import { readCachedAccount } from '@/services/sessionCache';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { Alert } from '@/services/alert';
import { colors, elevation, fontFamily } from '@/theme/tokens';

type TabMeta = {
  label: string;
  icon: NavIconName;
};

const TAB_META: Record<string, TabMeta> = {
  index: { label: 'Home', icon: 'home' },
  orbit: { label: 'Orbit', icon: 'orbit' },
  connect: { label: 'Connect', icon: 'connect' },
  live: { label: 'Live', icon: 'live' },
};

const VISIBLE_ORDER = ['index', 'orbit', 'heart-action', 'connect', 'live'] as const;
const SWIPE_TABS = [
  { name: 'index', href: '/(tabs)' },
  { name: 'orbit', href: '/(tabs)/orbit' },
  { name: 'connect', href: '/(tabs)/connect' },
  { name: 'live', href: '/(tabs)/live' },
] as const;

function swipeIndexForPath(pathname: string): number {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/index' || clean === '/(tabs)' || clean === '/(tabs)/index') return 0;
  if (clean.endsWith('/orbit')) return 1;
  if (clean.endsWith('/connect')) return 2;
  if (clean.endsWith('/live')) return 3;
  return -1;
}

function CenterHeartButton({ onNotify }: { onNotify: (msg: string, sticky?: boolean) => void }) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const busyRef = useRef(false);

  const onPress = async () => {
    if (busyRef.current) return;
    tapHaptic();
    Animated.sequence([
      Animated.timing(scale, { toValue: 0.84, duration: 80, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, damping: 15, stiffness: 280, useNativeDriver: true }),
    ]).start();

    const cached = await readCachedAccount();
    if (!cached?.partnerId) {
      router.push('/(tabs)/connect' as unknown as Href);
      return;
    }
    busyRef.current = true;
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.45, duration: 380, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 380, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    onNotify('Sending…', true);
    try {
      await sendHeartbeat('thinking_of_you');
      successHaptic();
      onNotify(`Sent to ${cached.partnerName?.trim().split(' ')[0] ?? 'your partner'}`);
    } catch (error) {
      onNotify('');
      Alert.alert('Could not send', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      pulse.stop();
      opacity.setValue(1);
      busyRef.current = false;
    }
  };

  return (
    <Animated.View style={[styles.centerSlot, { opacity, transform: [{ scale }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send thinking of you"
        onPress={() => void onPress()}
        style={styles.centerButton}
      >
        <NavIcon name="heart" size={30} color={colors.accent} active />
      </Pressable>
    </Animated.View>
  );
}

function FloatingTabBar({ state, navigation, swipeX }: BottomTabBarProps & { swipeX: Animated.Value }) {
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s = Keyboard.addListener(showEvt, () => setKeyboardOpen(true));
    const h = Keyboard.addListener(hideEvt, () => setKeyboardOpen(false));
    return () => {
      s.remove();
      h.remove();
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const showToast = (message: string, sticky = false) => {
    if (toastTimer.current) { clearTimeout(toastTimer.current); toastTimer.current = null; }
    if (!message) {
      Animated.timing(toastOpacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setToast(null);
      });
      return;
    }
    setToast(message);
    Animated.timing(toastOpacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    if (!sticky) {
      toastTimer.current = setTimeout(() => {
        Animated.timing(toastOpacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(({ finished }) => {
          if (finished) setToast(null);
        });
      }, 1800);
    }
  };

  const counterSwipeX = useMemo(() => Animated.multiply(swipeX, -1), [swipeX]);

  if (keyboardOpen) return null;

  const bottomOffset = Math.max(insets.bottom + 8, 14);

  return (
    <Animated.View
      style={[
        styles.floatingWrap,
        { bottom: bottomOffset, transform: [{ translateX: counterSwipeX }] },
      ]}
      pointerEvents="box-none"
    >
      {toast ? (
        <Animated.View pointerEvents="none" style={[styles.toastPill, { opacity: toastOpacity }]}>
          <View style={styles.toastDot} />
          <Text style={styles.toastText} numberOfLines={1}>{toast}</Text>
        </Animated.View>
      ) : null}

      <View style={styles.pillBar}>
        {/* Whisper-thin glass highlight across top center of pill */}
        <View pointerEvents="none" style={styles.topSheen} />

        {VISIBLE_ORDER.map((name) => {
          if (name === 'heart-action') {
            return <CenterHeartButton key={name} onNotify={showToast} />;
          }

          const routeIndex = state.routes.findIndex((r) => r.name === name);
          const route = routeIndex >= 0 ? state.routes[routeIndex] : null;
          if (!route) return null;

          const focused = state.index === routeIndex;
          const meta = TAB_META[name];

          const onPress = () => {
            tapHaptic();
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={meta.label}
              onPress={onPress}
              style={styles.tabSlot}
            >
              <View style={[styles.tabPill, focused && styles.tabPillActive]}>
                <NavIcon
                  name={meta.icon}
                  size={19}
                  color={focused ? colors.accent : '#7A908A'}
                  active={focused}
                />
                <Text style={[styles.tabLabel, focused && styles.tabLabelActive]} numberOfLines={1}>
                  {meta.label}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}

export default function TabsLayout() {
  const pathname = usePathname();
  const currentIdxRef = useRef(swipeIndexForPath(pathname));
  const keyboardOpenRef = useRef(false);
  const swipeAnimatingRef = useRef(false);
  const swipeX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    currentIdxRef.current = swipeIndexForPath(pathname);
  }, [pathname]);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s = Keyboard.addListener(showEvt, () => { keyboardOpenRef.current = true; });
    const h = Keyboard.addListener(hideEvt, () => { keyboardOpenRef.current = false; });
    return () => {
      s.remove();
      h.remove();
    };
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (evt, gesture) => {
          if (keyboardOpenRef.current || swipeAnimatingRef.current) return false;
          if (evt.nativeEvent.touches.length !== 1) return false;
          const idx = currentIdxRef.current;
          if (idx < 0) return false;
          // Easy, natural horizontal grab that still respects vertical scrolling.
          return (
            Math.abs(gesture.dx) > 12 &&
            Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25
          );
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, gesture) => {
          const idx = currentIdxRef.current;
          const goingRight = gesture.dx > 0;
          const atEdge =
            (goingRight && idx <= 0) || (!goingRight && idx >= SWIPE_TABS.length - 1);
          const factor = atEdge ? 0.14 : 0.52;
          const limit = atEdge ? 26 : 78;
          const clamped = Math.max(-limit, Math.min(limit, gesture.dx * factor));
          swipeX.setValue(clamped);
        },
        onPanResponderRelease: (_, gesture) => {
          const idx = currentIdxRef.current;
          const quickFlick = Math.abs(gesture.vx) > 0.28 && Math.abs(gesture.dx) > 18;
          const farDrag = Math.abs(gesture.dx) > 40;
          const shouldSwitch = idx >= 0 && (farDrag || quickFlick);
          let targetIdx = idx;

          if (shouldSwitch) {
            if (gesture.dx < 0 && idx < SWIPE_TABS.length - 1) targetIdx = idx + 1;
            else if (gesture.dx > 0 && idx > 0) targetIdx = idx - 1;
          }

          if (targetIdx !== idx && targetIdx >= 0 && targetIdx < SWIPE_TABS.length) {
            const goingNext = targetIdx > idx;
            swipeAnimatingRef.current = true;
            tapHaptic();
            currentIdxRef.current = targetIdx;

            // Smooth directional handoff: glide out, switch tab, glide in from opposite edge.
            Animated.timing(swipeX, {
              toValue: goingNext ? -56 : 56,
              duration: 75,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }).start(() => {
              router.navigate(SWIPE_TABS[targetIdx].href as unknown as Href);
              swipeX.setValue(goingNext ? 48 : -48);
              Animated.timing(swipeX, {
                toValue: 0,
                duration: 210,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }).start(() => {
                swipeAnimatingRef.current = false;
              });
            });
            return;
          }

          Animated.spring(swipeX, {
            toValue: 0,
            damping: 20,
            stiffness: 320,
            mass: 0.65,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          if (swipeAnimatingRef.current) return;
          Animated.spring(swipeX, {
            toValue: 0,
            damping: 20,
            stiffness: 320,
            mass: 0.65,
            useNativeDriver: true,
          }).start();
        },
      }),
    [swipeX],
  );

  return (
    <View style={styles.tabsRoot} {...panResponder.panHandlers}>
      <Animated.View style={[styles.tabsInner, { transform: [{ translateX: swipeX }] }]}>
        <Tabs
          tabBar={(props) => <FloatingTabBar {...props} swipeX={swipeX} />}
          screenOptions={{
            headerShown: false,
            freezeOnBlur: true,
            sceneStyle: { backgroundColor: colors.background },
            animation: 'fade',
            transitionSpec: { animation: 'timing', config: { duration: 110 } },
          }}
        >
          <Tabs.Screen name="index" />
          <Tabs.Screen name="orbit" />
          <Tabs.Screen name="heart-action" />
          <Tabs.Screen name="connect" />
          <Tabs.Screen name="live" />
          <Tabs.Screen name="settings" options={{ href: null }} />
          <Tabs.Screen name="memories" options={{ href: null }} />
        </Tabs>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabsRoot: {
    flex: 1,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  tabsInner: {
    flex: 1,
  },
  floatingWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    gap: 10,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: 'rgba(11, 20, 18, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.30)',
    overflow: 'hidden',
  },
  toastDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  toastText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  pillBar: {
    width: '100%',
    maxWidth: 420,
    height: 62,
    borderRadius: 31,
    backgroundColor: 'rgba(10, 18, 17, 0.97)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 7,
    overflow: 'hidden',
    ...elevation.floating,
  },
  topSheen: {
    position: 'absolute',
    top: 0,
    left: 44,
    right: 44,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  tabSlot: {
    flex: 1,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPill: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    height: 44,
    minWidth: 56,
    paddingHorizontal: 9,
    borderRadius: 22,
    overflow: 'hidden',
  },
  tabPillActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.11)',
  },
  tabLabel: {
    fontFamily: fontFamily.medium,
    fontSize: 10,
    fontWeight: '500',
    letterSpacing: 0.15,
    color: '#7A908A',
  },
  tabLabelActive: {
    color: colors.text,
    fontWeight: '600',
  },
  centerSlot: {
    width: 58,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerButton: {
    width: 52,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
