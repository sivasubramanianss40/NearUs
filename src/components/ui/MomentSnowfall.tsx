import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { tapHaptic } from '@/services/haptics';

type FlakeSpec = {
  id: number;
  leftPct: number;
  size: number;
  opacity: number;
  duration: number;
  delay: number;
  driftX: number;
  tint: string;
};

// Slow, serene winter snowfall (11s–18.5s fall durations) in 3 depth layers
const FALLING_FLAKES: FlakeSpec[] = [
  { id: 0, leftPct: 5, size: 2.8, opacity: 0.62, duration: 13800, delay: 0, driftX: 18, tint: '#F4FBFA' },
  { id: 1, leftPct: 12, size: 1.9, opacity: 0.40, duration: 17600, delay: 1800, driftX: -14, tint: '#DCEEEA' },
  { id: 2, leftPct: 20, size: 3.6, opacity: 0.68, duration: 12200, delay: 600, driftX: 22, tint: '#FFFFFF' },
  { id: 3, leftPct: 28, size: 2.2, opacity: 0.46, duration: 16200, delay: 3200, driftX: -16, tint: '#E6F5F2' },
  { id: 4, leftPct: 36, size: 3.0, opacity: 0.60, duration: 14400, delay: 1400, driftX: 16, tint: '#FFFFFF' },
  { id: 5, leftPct: 44, size: 1.8, opacity: 0.36, duration: 18400, delay: 4200, driftX: -12, tint: '#D5EBE6' },
  { id: 6, leftPct: 52, size: 3.4, opacity: 0.66, duration: 12800, delay: 2400, driftX: 20, tint: '#F7FCFB' },
  { id: 7, leftPct: 60, size: 2.3, opacity: 0.48, duration: 15800, delay: 900, driftX: -18, tint: '#E8F6F3' },
  { id: 8, leftPct: 68, size: 2.9, opacity: 0.58, duration: 13600, delay: 3600, driftX: 14, tint: '#FFFFFF' },
  { id: 9, leftPct: 76, size: 2.0, opacity: 0.42, duration: 17200, delay: 400, driftX: -16, tint: '#D9EFEA' },
  { id: 10, leftPct: 84, size: 3.2, opacity: 0.64, duration: 12600, delay: 2800, driftX: 16, tint: '#F2FAF8' },
  { id: 11, leftPct: 91, size: 2.5, opacity: 0.50, duration: 15200, delay: 5100, driftX: -14, tint: '#FFFFFF' },
  { id: 12, leftPct: 16, size: 3.8, opacity: 0.62, duration: 11600, delay: 6400, driftX: 24, tint: '#FFFFFF' },
  { id: 13, leftPct: 48, size: 2.1, opacity: 0.44, duration: 16800, delay: 5800, driftX: -14, tint: '#E2F3EF' },
  { id: 14, leftPct: 79, size: 2.7, opacity: 0.54, duration: 14200, delay: 7200, driftX: 12, tint: '#F4FBFA' },
];

type BurstFlake = {
  id: number;
  startX: number;
  size: number;
  driftX: number;
  dropY: number;
};

function SingleFlake({ spec, fallHeight }: { spec: FlakeSpec; fallHeight: number }) {
  const prog = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let active = true;
    const loopOnce = () => {
      if (!active) return;
      prog.setValue(0);
      Animated.timing(prog, {
        toValue: 1,
        duration: spec.duration,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && active) loopOnce();
      });
    };

    prog.setValue(0);
    Animated.timing(prog, {
      toValue: 1,
      duration: spec.duration,
      delay: spec.delay,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && active) loopOnce();
    });

    return () => {
      active = false;
      prog.stopAnimation();
    };
  }, [prog, spec.duration, spec.delay]);

  const translateY = prog.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, fallHeight],
  });
  const translateX = prog.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, spec.driftX, -spec.driftX * 0.3, -spec.driftX, spec.driftX * 0.4],
  });
  const opacity = prog.interpolate({
    inputRange: [0, 0.1, 0.85, 1],
    outputRange: [0, spec.opacity, spec.opacity * 0.8, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: `${spec.leftPct}%`,
        width: spec.size,
        height: spec.size,
        borderRadius: spec.size / 2,
        backgroundColor: spec.tint,
        opacity,
        transform: [{ translateX }, { translateY }],
      }}
    />
  );
}

/**
 * Calm, realistic slow snowfall drifting down the screen toward the navbar.
 */
export function HomeSnowfallOverlay({ height = 780 }: { height?: number }) {
  const reduced = useReducedMotion();
  if (reduced) return null;

  return (
    <View style={styles.overlayWrap} pointerEvents="none">
      {FALLING_FLAKES.map((flake) => (
        <SingleFlake key={flake.id} spec={flake} fallHeight={height} />
      ))}
    </View>
  );
}

/**
 * Real gradually accumulating snowdrift resting right on top of the floating navbar pill.
 * Starts completely clear (0), slowly builds up over ~28 seconds as snow falls,
 * and can be brushed off anytime by swiping left or right across the top of the navbar.
 */
export function NavbarSnowCap({ barWidth }: { barWidth: number }) {
  const reduced = useReducedMotion();
  const [hasSnow, setHasSnow] = useState(reduced);
  const [burstKey, setBurstKey] = useState(0);
  const [burstDir, setBurstDir] = useState<1 | -1>(1);
  const [burstActive, setBurstActive] = useState(false);

  const capOpacity = useRef(new Animated.Value(reduced ? 0.82 : 0)).current;
  const capSlideX = useRef(new Animated.Value(0)).current;
  const capScaleY = useRef(new Animated.Value(reduced ? 1 : 0.04)).current;
  const burstProg = useRef(new Animated.Value(0)).current;

  const clearedRef = useRef(false);
  const hasSnowRef = useRef(reduced);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accumAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const w = Math.max(220, Math.min(420, barWidth));

  const burstFlakes = useMemo<BurstFlake[]>(
    () => [
      { id: 1, startX: w * 0.14, size: 3.6, driftX: 46, dropY: 62 },
      { id: 2, startX: w * 0.26, size: 2.8, driftX: 60, dropY: 74 },
      { id: 3, startX: w * 0.38, size: 4.0, driftX: 48, dropY: 68 },
      { id: 4, startX: w * 0.50, size: 2.6, driftX: 66, dropY: 82 },
      { id: 5, startX: w * 0.62, size: 3.8, driftX: 44, dropY: 64 },
      { id: 6, startX: w * 0.74, size: 3.0, driftX: 56, dropY: 76 },
      { id: 7, startX: w * 0.86, size: 3.4, driftX: 42, dropY: 60 },
    ],
    [w],
  );

  const startGradualAccumulation = (initialDelayMs: number) => {
    if (reduced || !mountedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    accumAnimRef.current?.stop();

    capSlideX.setValue(0);
    capOpacity.setValue(0);
    capScaleY.setValue(0.04);
    clearedRef.current = false;
    hasSnowRef.current = false;
    setHasSnow(false);

    timerRef.current = setTimeout(() => {
      if (!mountedRef.current || clearedRef.current) return;
      hasSnowRef.current = true;
      setHasSnow(true);

      // Build up gently and realistically over ~26 seconds in soft stages
      const anim = Animated.parallel([
        Animated.sequence([
          Animated.timing(capOpacity, {
            toValue: 0.32,
            duration: 6000,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(capOpacity, {
            toValue: 0.68,
            duration: 9500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(capOpacity, {
            toValue: 0.92,
            duration: 10500,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
        Animated.timing(capScaleY, {
          toValue: 1,
          duration: 26000,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]);
      accumAnimRef.current = anim;
      anim.start();
    }, initialDelayMs);
  };

  useEffect(() => {
    mountedRef.current = true;
    startGradualAccumulation(3200);
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      accumAnimRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  const sweepAway = (direction: 1 | -1) => {
    if (clearedRef.current || !hasSnowRef.current) return;
    clearedRef.current = true;
    hasSnowRef.current = false;
    accumAnimRef.current?.stop();
    tapHaptic();
    setBurstDir(direction);
    setBurstKey((k) => k + 1);
    setBurstActive(true);
    setHasSnow(false);

    burstProg.setValue(0);
    Animated.parallel([
      Animated.timing(capSlideX, {
        toValue: direction * 84,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(capOpacity, {
        toValue: 0,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(capScaleY, {
        toValue: 0.08,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(burstProg, {
        toValue: 1,
        duration: 1450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished && mountedRef.current) setBurstActive(false);
    });

    // Stay clear for 8s, then slowly start dusting and accumulating again from zero
    startGradualAccumulation(8000);
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (evt, gs) => {
        if (!hasSnowRef.current || clearedRef.current || evt.nativeEvent.touches.length !== 1) return false;
        return Math.abs(gs.dx) > 8 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.1;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, gs) => {
        if (clearedRef.current || !hasSnowRef.current) return;
        const clamped = Math.max(-56, Math.min(56, gs.dx * 0.65));
        capSlideX.setValue(clamped);
        if (Math.abs(gs.dx) > 34) {
          sweepAway(gs.dx >= 0 ? 1 : -1);
        }
      },
      onPanResponderRelease: (_, gs) => {
        if (clearedRef.current || !hasSnowRef.current) return;
        if (Math.abs(gs.dx) > 20 || Math.abs(gs.vx) > 0.24) {
          sweepAway(gs.dx >= 0 ? 1 : -1);
          return;
        }
        Animated.timing(capSlideX, {
          toValue: 0,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      },
      onPanResponderTerminate: () => {
        if (clearedRef.current || !hasSnowRef.current) return;
        Animated.timing(capSlideX, {
          toValue: 0,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  return (
    <View style={[styles.navCapAnchor, { width: w }]} pointerEvents="box-none">
      {/* Gradual soft snowdrift hugging the rounded top edge of the floating navbar pill */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.capVisual,
          {
            opacity: capOpacity,
            transform: [{ translateX: capSlideX }, { scaleY: capScaleY }],
          },
        ]}
      >
        <Svg width={w} height={18} viewBox={`0 0 ${w} 18`}>
          <Defs>
            <LinearGradient id="navSnowGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
              <Stop offset="62%" stopColor="#E4F2EE" stopOpacity="0.86" />
              <Stop offset="100%" stopColor="#A9CFC7" stopOpacity="0.22" />
            </LinearGradient>
          </Defs>
          <Path
            d={`M28 15
                C ${w * 0.14} 3, ${w * 0.22} 2, ${w * 0.30} 9
                C ${w * 0.39} 13, ${w * 0.46} 1, ${w * 0.54} 5
                C ${w * 0.62} 8, ${w * 0.70} 0, ${w * 0.79} 7
                C ${w * 0.86} 11, ${w * 0.90} 6, ${w - 28} 15
                L ${w - 28} 17
                L 28 17 Z`}
            fill="url(#navSnowGrad)"
          />
        </Svg>
      </Animated.View>

      {/* Swipe strip right along top of the navbar to brush off settled snow */}
      {hasSnow && !reduced ? (
        <View
          style={styles.swipeStrip}
          {...panResponder.panHandlers}
          accessibilityLabel="Swipe to clear snow from navigation bar"
        />
      ) : null}

      {/* Gentle tumble burst when snow is swept away */}
      {burstActive ? (
        <View key={burstKey} style={styles.burstLayer} pointerEvents="none">
          {burstFlakes.map((f) => {
            const tx = burstProg.interpolate({
              inputRange: [0, 1],
              outputRange: [0, burstDir * f.driftX],
            });
            const ty = burstProg.interpolate({
              inputRange: [0, 1],
              outputRange: [0, f.dropY],
            });
            const op = burstProg.interpolate({
              inputRange: [0, 0.14, 0.75, 1],
              outputRange: [0.92, 0.86, 0.45, 0],
            });
            return (
              <Animated.View
                key={f.id}
                style={{
                  position: 'absolute',
                  top: 6,
                  left: f.startX,
                  width: f.size,
                  height: f.size,
                  borderRadius: f.size / 2,
                  backgroundColor: '#F4FBFA',
                  opacity: op,
                  transform: [{ translateX: tx }, { translateY: ty }],
                }}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlayWrap: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
    zIndex: 4,
  },
  navCapAnchor: {
    position: 'absolute',
    top: -12,
    height: 18,
    alignSelf: 'center',
    zIndex: 20,
  },
  capVisual: {
    width: '100%',
    height: 18,
    alignItems: 'center',
    transformOrigin: 'bottom',
  },
  swipeStrip: {
    position: 'absolute',
    top: -6,
    left: 14,
    right: 14,
    height: 28,
  },
  burstLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 96,
  },
});
