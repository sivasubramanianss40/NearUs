import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, PanResponder, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Tabs, router, usePathname, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { NavIcon, type NavIconName } from '@/components/ui/NavIcon';
import { NavbarSnowCap, HomeSnowfallOverlay, emitSnowWind } from '@/components/ui/MomentSnowfall';
import { describeHeartbeatDelivery, sendHeartbeat } from '@/services/pairing';
import { readCachedAccount } from '@/services/sessionCache';
import { errorHaptic, successHaptic, tapHaptic } from '@/services/haptics';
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

function CenterHeartButton({ onNotify }: { onNotify: (msg: string, sticky?: boolean, tone?: 'ok' | 'warn' | 'sending') => void }) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [heartFailed, setHeartFailed] = useState(false);
  const busyRef = useRef(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
  }, []);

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
    setHeartFailed(false);
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.45, duration: 380, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 380, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    onNotify('Sending…', true, 'sending');
    try {
      const { delivery } = await sendHeartbeat('thinking_of_you');
      const verdict = describeHeartbeatDelivery('Thinking of you', cached.partnerName, delivery);
      if (verdict.delivered) {
        successHaptic();
        setHeartFailed(false);
        onNotify(verdict.message, false, 'ok');
      } else {
        errorHaptic();
        setHeartFailed(true);
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
        resetTimerRef.current = setTimeout(() => setHeartFailed(false), 2400);
        onNotify(verdict.message, false, 'warn');
      }
    } catch (error) {
      errorHaptic();
      setHeartFailed(true);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => setHeartFailed(false), 2400);
      onNotify(`Not sent · check connection`, false, 'warn');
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
        <NavIcon name="heart" size={30} color={heartFailed ? colors.dangerText : colors.accent} active />
      </Pressable>
    </Animated.View>
  );
}

function FloatingTabBar({
  state,
  navigation,
  onNavigateRef,
}: BottomTabBarProps & {
  onNavigateRef: React.MutableRefObject<((name: string) => void) | null>;
}) {
  useEffect(() => {
    onNavigateRef.current = (name: string) => {
      navigation.navigate(name);
    };
    return () => {
      onNavigateRef.current = null;
    };
  }, [navigation, onNavigateRef]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'ok' | 'warn' | 'sending'>('ok');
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

  const showToast = (message: string, sticky = false, tone: 'ok' | 'warn' | 'sending' = 'ok') => {
    if (toastTimer.current) { clearTimeout(toastTimer.current); toastTimer.current = null; }
    if (!message) {
      Animated.timing(toastOpacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setToast(null);
      });
      return;
    }
    setToastTone(tone);
    setToast(message);
    Animated.timing(toastOpacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    if (!sticky) {
      toastTimer.current = setTimeout(() => {
        Animated.timing(toastOpacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(({ finished }) => {
          if (finished) setToast(null);
        });
      }, 2400);
    }
  };

  const bottomOffset = Math.max(insets.bottom + 8, 14);

  return (
    <View style={styles.tabBarLayer} pointerEvents="box-none">
      {/* True sibling directly behind the solid opaque navbar pill: snow falls full-screen
          (above, left, right, and below the pill) while hidden cleanly behind the pill. */}
      <HomeSnowfallOverlay
        height={Math.max(height, 780)}
        width={width}
        bottomInset={0}
      />

      {!keyboardOpen ? (
      <View style={[styles.floatingWrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      {toast ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toastPill,
            toastTone === 'warn' && styles.toastPillWarn,
            { opacity: toastOpacity },
          ]}
        >
          <View
            style={[
              styles.toastDot,
              toastTone === 'warn' && styles.toastDotWarn,
              toastTone === 'sending' && styles.toastDotSending,
            ]}
          />
          <Text style={styles.toastText} numberOfLines={1}>{toast}</Text>
        </Animated.View>
      ) : null}

      <View style={styles.pillOuter}>
        <NavbarSnowCap barWidth={Math.min(420, Math.max(220, width - 32))} />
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
      </View>
      </View>
      ) : null}
    </View>
  );
}

export default function TabsLayout() {
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();
  const currentIdxRef = useRef(swipeIndexForPath(pathname));
  const keyboardOpenRef = useRef(false);
  const swipedRef = useRef(false);
  const navigateRef = useRef<((name: string) => void) | null>(null);
  const windSeqRef = useRef(0);
  const lastTouchRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const handleSnowTouchMove = useCallback((evt: { nativeEvent: { pageX: number; pageY: number } }) => {
    const { pageX: x, pageY: y } = evt.nativeEvent;
    const now = Date.now();
    const prev = lastTouchRef.current;
    // Throttle wind impulses (~65ms) and emit directly via pub/sub (ZERO TabsLayout/screen re-renders!)
    if (prev && now - prev.t < 65) return;
    const vx = prev ? x - prev.x : 0;
    const vy = prev ? y - prev.y : 0;
    lastTouchRef.current = { x, y, t: now };
    if (Math.hypot(vx, vy) < 3) return;
    windSeqRef.current += 1;
    emitSnowWind({ x, y, vx, vy, seq: windSeqRef.current });
  }, []);

  const handleSnowTouchEnd = useCallback(() => {
    lastTouchRef.current = null;
  }, []);

  const renderTabBar = useCallback(
    (props: BottomTabBarProps) => (
      <FloatingTabBar {...props} onNavigateRef={navigateRef} />
    ),
    [],
  );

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
          if (keyboardOpenRef.current) return false;
          if (evt.nativeEvent.touches.length !== 1) return false;
          const idx = currentIdxRef.current;
          if (idx < 0) return false;
          return (
            Math.abs(gesture.dx) > 14 &&
            Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.3
          );
        },
        onPanResponderGrant: () => {
          swipedRef.current = false;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_, gesture) => {
          if (swipedRef.current) return;
          const idx = currentIdxRef.current;
          const threshold = Math.abs(gesture.dx) > 38 || Math.abs(gesture.vx) > 0.28;
          if (idx < 0 || !threshold) return;

          let targetIdx = idx;
          if (gesture.dx < 0 && idx < SWIPE_TABS.length - 1) targetIdx = idx + 1;
          else if (gesture.dx > 0 && idx > 0) targetIdx = idx - 1;

          if (targetIdx !== idx) {
            swipedRef.current = true;
            tapHaptic();
            currentIdxRef.current = targetIdx;
            const target = SWIPE_TABS[targetIdx];
            if (navigateRef.current) navigateRef.current(target.name);
            else router.navigate(target.href as unknown as Href);
          }
        },
        onPanResponderTerminate: () => {
          swipedRef.current = false;
        },
      }),
    [],
  );

  return (
    <View
      style={styles.tabsRoot}
      {...panResponder.panHandlers}
      onTouchMove={handleSnowTouchMove}
      onTouchEnd={handleSnowTouchEnd}
      onTouchCancel={handleSnowTouchEnd}
    >
      <Tabs
        detachInactiveScreens={false}
        tabBar={renderTabBar}
        screenOptions={{
          headerShown: false,
          lazy: false,
          freezeOnBlur: false,
          sceneStyle: { backgroundColor: colors.background },
          animation: 'fade',
          transitionSpec: {
            animation: 'timing',
            config: { duration: 160, easing: Easing.inOut(Easing.ease) },
          },
        }}
      >
        <Tabs.Screen name="index" />
        <Tabs.Screen name="orbit" />
        <Tabs.Screen name="heart-action" options={{ lazy: true }} />
        <Tabs.Screen name="connect" />
        <Tabs.Screen name="live" />
        <Tabs.Screen name="settings" options={{ href: null, lazy: true }} />
        <Tabs.Screen name="memories" options={{ href: null, lazy: true }} />
      </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  tabsRoot: {
    flex: 1,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  tabBarLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
    elevation: 4,
  },
  floatingWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    gap: 10,
    zIndex: 50,
    elevation: 24,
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
  toastPillWarn: {
    backgroundColor: 'rgba(28, 12, 13, 0.96)',
    borderColor: colors.dangerBorder,
  },
  toastDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  toastDotWarn: {
    backgroundColor: colors.dangerText,
  },
  toastDotSending: {
    backgroundColor: colors.textMuted,
  },
  toastText: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  pillOuter: {
    width: '100%',
    maxWidth: 420,
    position: 'relative',
    alignItems: 'center',
  },
  pillBar: {
    width: '100%',
    maxWidth: 420,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#0A1211',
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
