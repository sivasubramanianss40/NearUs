import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

type SyncPhase = 'idle' | 'syncing' | 'done';

type ModernRefreshScrollProps = ScrollViewProps & {
  refreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
};

/**
 * Blur-only minimal pull-to-sync wrapper.
 * - Hides the native Android/iOS loading circle completely off-screen.
 * - Gives a gentle haptic pulse, soft frosted screen veil + depth settle,
 *   and a whisper-quiet text notice ("Syncing" -> "Up to date").
 */
export function ModernRefreshScroll({
  refreshing,
  onRefresh,
  children,
  style,
  contentContainerStyle,
  ...rest
}: ModernRefreshScrollProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();

  const [phase, setPhase] = useState<SyncPhase>('idle');

  const veilOpacity = useRef(new Animated.Value(0)).current;
  const contentScale = useRef(new Animated.Value(1)).current;
  const noticeOpacity = useRef(new Animated.Value(0)).current;
  const noticeY = useRef(new Animated.Value(-6)).current;

  const phaseRef = useRef<SyncPhase>('idle');
  const startedAtRef = useRef<number | null>(null);
  const finishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const noticeTop = Math.max(insets.top + 12, 22);

  const clearTimers = useCallback(() => {
    if (finishTimerRef.current) { clearTimeout(finishTimerRef.current); finishTimerRef.current = null; }
    if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null; }
  }, []);

  const enterSync = useCallback(() => {
    clearTimers();
    startedAtRef.current = Date.now();
    phaseRef.current = 'syncing';
    setPhase('syncing');

    Animated.parallel([
      Animated.timing(veilOpacity, {
        toValue: 0.56,
        duration: 200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(contentScale, {
        toValue: reduced ? 1 : 0.985,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(noticeOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(noticeY, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [clearTimers, contentScale, noticeOpacity, noticeY, reduced, veilOpacity]);

  const exitSync = useCallback(() => {
    Animated.parallel([
      Animated.timing(veilOpacity, {
        toValue: 0,
        duration: 280,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(contentScale, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(noticeOpacity, {
        toValue: 0,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(noticeY, {
        toValue: -4,
        duration: 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished && phaseRef.current !== 'syncing') {
        phaseRef.current = 'idle';
        setPhase('idle');
      }
    });
  }, [contentScale, noticeOpacity, noticeY, veilOpacity]);

  const handleNativeRefresh = useCallback(() => {
    tapHaptic();
    enterSync();
    onRefresh();
  }, [enterSync, onRefresh]);

  useEffect(() => {
    if (refreshing) {
      if (phaseRef.current !== 'syncing') enterSync();
      return;
    }
    if (phaseRef.current === 'syncing') {
      const elapsed = startedAtRef.current ? Date.now() - startedAtRef.current : 500;
      const waitMs = Math.max(0, 480 - elapsed);
      finishTimerRef.current = setTimeout(() => {
        phaseRef.current = 'done';
        setPhase('done');
        successHaptic();
        hideTimerRef.current = setTimeout(() => {
          exitSync();
        }, 780);
      }, waitMs);
    }
  }, [refreshing, enterSync, exitSync]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const isDone = phase === 'done';

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.flex, { transform: [{ scale: contentScale }] }]}>
        <ScrollView
          {...rest}
          style={[styles.scrollBg, style]}
          contentContainerStyle={contentContainerStyle}
          refreshControl={
            <RefreshControl
              // Keep the native gesture trigger completely invisible — feedback is blur + text only.
              refreshing={false}
              onRefresh={handleNativeRefresh}
              colors={['transparent']}
              progressBackgroundColor="transparent"
              tintColor="transparent"
              progressViewOffset={-500}
            />
          }
        >
          {children}
        </ScrollView>
      </Animated.View>

      {/* Soft frosted obsidian screen veil */}
      <Animated.View pointerEvents="none" style={[styles.veil, { opacity: veilOpacity }]} />

      {/* Minimal text-only sync notice (no spinner, no icon) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.noticeWrap,
          { top: noticeTop, opacity: noticeOpacity, transform: [{ translateY: noticeY }] },
        ]}
      >
        <Text style={[styles.noticeText, isDone && styles.noticeDone]} numberOfLines={1}>
          {isDone ? 'Up to date' : 'Syncing…'}
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scrollBg: { backgroundColor: colors.background },
  veil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#09100F',
    zIndex: 40,
  },
  noticeWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 60,
    elevation: 16,
  },
  noticeText: {
    fontFamily: fontFamily.medium,
    fontSize: 13,
    fontWeight: '500',
    color: colors.textMuted,
    letterSpacing: 0.3,
  },
  noticeDone: {
    color: colors.accent,
  },
});
