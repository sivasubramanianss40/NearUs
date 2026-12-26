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

const FALLING_FLAKES: FlakeSpec[] = [
  { id: 0, leftPct: 6, size: 3.2, opacity: 0.72, duration: 7200, delay: 0, driftX: 16, tint: '#F2FAF8' },
  { id: 1, leftPct: 14, size: 2.2, opacity: 0.48, duration: 9400, delay: 1100, driftX: -12, tint: '#DCEEEA' },
  { id: 2, leftPct: 23, size: 4.0, opacity: 0.78, duration: 6800, delay: 400, driftX: 20, tint: '#FFFFFF' },
  { id: 3, leftPct: 31, size: 2.5, opacity: 0.52, duration: 8600, delay: 2200, driftX: -14, tint: '#E6F5F2' },
  { id: 4, leftPct: 40, size: 3.4, opacity: 0.68, duration: 7600, delay: 900, driftX: 14, tint: '#FFFFFF' },
  { id: 5, leftPct: 49, size: 2.0, opacity: 0.42, duration: 10200, delay: 1800, driftX: -10, tint: '#D5EBE6' },
  { id: 6, leftPct: 58, size: 3.8, opacity: 0.74, duration: 7000, delay: 2600, driftX: 18, tint: '#F7FCFB' },
  { id: 7, leftPct: 67, size: 2.6, opacity: 0.54, duration: 8900, delay: 600, driftX: -16, tint: '#E8F6F3' },
  { id: 8, leftPct: 76, size: 3.2, opacity: 0.66, duration: 7400, delay: 1500, driftX: 12, tint: '#FFFFFF' },
  { id: 9, leftPct: 84, size: 2.3, opacity: 0.46, duration: 9600, delay: 300, driftX: -15, tint: '#D9EFEA' },
  { id: 10, leftPct: 92, size: 3.6, opacity: 0.72, duration: 7100, delay: 2000, driftX: 14, tint: '#F2FAF8' },
  { id: 11, leftPct: 19, size: 2.8, opacity: 0.58, duration: 8200, delay: 3400, driftX: -18, tint: '#FFFFFF' },
  { id: 12, leftPct: 45, size: 4.2, opacity: 0.70, duration: 6600, delay: 4200, driftX: 22, tint: '#FFFFFF' },
  { id: 13, leftPct: 72, size: 2.4, opacity: 0.50, duration: 9100, delay: 3800, driftX: -12, tint: '#E2F3EF' },
  { id: 14, leftPct: 88, size: 3.0, opacity: 0.60, duration: 7900, delay: 4700, driftX: 10, tint: '#F4FBFA' },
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
    const run = () => {
      if (!active) return;
      prog.setValue(0);
      Animated.timing(prog, {
        toValue: 1,
        duration: spec.duration,
        delay: spec.delay,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && active) {
          // Loop cleanly without re-applying initial start delay every cycle
          const loopOnce = () => {
            if (!active) return;
            prog.setValue(0);
            Animated.timing(prog, {
              toValue: 1,
              duration: spec.duration,
              easing: Easing.linear,
              useNativeDriver: true,
            }).start(({ finished: done }) => {
              if (done && active) loopOnce();
            });
          };
          loopOnce();
        }
      });
    };
    run();
    return () => {
      active = false;
      prog.stopAnimation();
    };
  }, [prog, spec.duration, spec.delay]);

  const translateY = prog.interpolate({
    inputRange: [0, 1],
    outputRange: [-16, fallHeight],
  });
  const translateX = prog.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, spec.driftX, 0, -spec.driftX * 0.8, spec.driftX * 0.3],
  });
  const opacity = prog.interpolate({
    inputRange: [0, 0.08, 0.82, 1],
    outputRange: [0, spec.opacity, spec.opacity * 0.85, 0],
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
 * Ambient snowfall layer: soft drifting snowflakes across 3 depth layers
 * falling gently from top to bottom of the Home screen.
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
 * Interactive snowdrift resting along the top edge of the "A little moment" card.
 * Builds up softly over time; swipe left or right across the card edge to
 * brush the snow away into a gentle puff of falling flakes.
 */
export function MomentSnowCap({ width }: { width: number }) {
  const reduced = useReducedMotion();
  const [snowLevel, setSnowLevel] = useState(reduced ? 1 : 0.85);
  const [burstKey, setBurstKey] = useState(0);
  const [burstDir, setBurstDir] = useState<1 | -1>(1);
  const [burstActive, setBurstActive] = useState(false);

  const capOpacity = useRef(new Animated.Value(reduced ? 1 : 0.9)).current;
  const capSlideX = useRef(new Animated.Value(0)).current;
  const capScaleY = useRef(new Animated.Value(reduced ? 1 : 0.9)).current;
  const burstProg = useRef(new Animated.Value(0)).current;
  const clearedRef = useRef(false);
  const refillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cardW = Math.max(220, width - 40);

  const burstFlakes = useMemo<BurstFlake[]>(
    () => [
      { id: 1, startX: cardW * 0.14, size: 4.0, driftX: 48, dropY: 160 },
      { id: 2, startX: cardW * 0.25, size: 3.2, driftX: 64, dropY: 210 },
      { id: 3, startX: cardW * 0.36, size: 4.4, driftX: 52, dropY: 190 },
      { id: 4, startX: cardW * 0.48, size: 3.0, driftX: 70, dropY: 240 },
      { id: 5, startX: cardW * 0.58, size: 4.2, driftX: 44, dropY: 175 },
      { id: 6, startX: cardW * 0.70, size: 3.4, driftX: 58, dropY: 225 },
      { id: 7, startX: cardW * 0.80, size: 3.8, driftX: 42, dropY: 165 },
      { id: 8, startX: cardW * 0.88, size: 2.8, driftX: 54, dropY: 205 },
    ],
    [cardW],
  );

  // Subtle ambient accumulation breath while settled
  useEffect(() => {
    return () => {
      if (refillTimerRef.current) clearTimeout(refillTimerRef.current);
    };
  }, []);

  const sweepAway = (direction: 1 | -1) => {
    if (clearedRef.current) return;
    clearedRef.current = true;
    tapHaptic();
    setBurstDir(direction);
    setBurstKey((k) => k + 1);
    setBurstActive(true);
    setSnowLevel(0);

    burstProg.setValue(0);
    Animated.parallel([
      Animated.timing(capSlideX, {
        toValue: direction * 90,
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
        toValue: 0.25,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(burstProg, {
        toValue: 1,
        duration: 1250,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setBurstActive(false);
    });

    // Fresh snow gradually drifts back and re-settles after ~11 seconds
    if (refillTimerRef.current) clearTimeout(refillTimerRef.current);
    refillTimerRef.current = setTimeout(() => {
      capSlideX.setValue(0);
      capScaleY.setValue(0.35);
      clearedRef.current = false;
      setSnowLevel(1);
      Animated.parallel([
        Animated.timing(capOpacity, {
          toValue: 0.94,
          duration: 3400,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(capScaleY, {
          toValue: 1,
          duration: 3400,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    }, 11_000);
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (evt, gs) => {
        if (clearedRef.current || evt.nativeEvent.touches.length !== 1) return false;
        return Math.abs(gs.dx) > 8 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.1;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, gs) => {
        if (clearedRef.current) return;
        const clamped = Math.max(-60, Math.min(60, gs.dx * 0.65));
        capSlideX.setValue(clamped);
        capOpacity.setValue(Math.max(0.25, 0.94 - Math.abs(gs.dx) / 110));
        if (Math.abs(gs.dx) > 36) {
          sweepAway(gs.dx >= 0 ? 1 : -1);
        }
      },
      onPanResponderRelease: (_, gs) => {
        if (clearedRef.current) return;
        if (Math.abs(gs.dx) > 22 || Math.abs(gs.vx) > 0.25) {
          sweepAway(gs.dx >= 0 ? 1 : -1);
          return;
        }
        Animated.parallel([
          Animated.timing(capSlideX, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.timing(capOpacity, { toValue: 0.94, duration: 180, useNativeDriver: true }),
        ]).start();
      },
      onPanResponderTerminate: () => {
        if (clearedRef.current) return;
        Animated.parallel([
          Animated.timing(capSlideX, { toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.timing(capOpacity, { toValue: 0.94, duration: 180, useNativeDriver: true }),
        ]).start();
      },
    }),
  ).current;

  return (
    <View style={styles.capAnchor} pointerEvents="box-none">
      {/* Settled soft snowdrift SVG sitting along the top rim of the card */}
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
        <Svg width={cardW} height={18} viewBox={`0 0 ${cardW} 18`}>
          <Defs>
            <LinearGradient id="snowGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
              <Stop offset="62%" stopColor="#E4F2EE" stopOpacity="0.88" />
              <Stop offset="100%" stopColor="#A9CFC7" stopOpacity="0.24" />
            </LinearGradient>
          </Defs>
          {/* Natural uneven settled drift hugging the rounded card top */}
          <Path
            d={`M14 14
                C ${cardW * 0.10} 2, ${cardW * 0.18} 1, ${cardW * 0.28} 8
                C ${cardW * 0.36} 12, ${cardW * 0.44} 1, ${cardW * 0.54} 4
                C ${cardW * 0.62} 7, ${cardW * 0.70} 0, ${cardW * 0.79} 6
                C ${cardW * 0.87} 10, ${cardW * 0.93} 4, ${cardW - 14} 14
                L ${cardW - 14} 17
                L 14 17 Z`}
            fill="url(#snowGrad)"
          />
        </Svg>
      </Animated.View>

      {/* Transparent swipe strip right over the settled snow cap */}
      {snowLevel > 0 && !reduced ? (
        <View
          style={styles.swipeStrip}
          {...panResponder.panHandlers}
          accessibilityLabel="Swipe to clear snow"
        />
      ) : null}

      {/* Burst of snow particles tumbling down when brushed away */}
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
              inputRange: [0, 0.12, 0.78, 1],
              outputRange: [0.95, 0.9, 0.5, 0],
            });
            return (
              <Animated.View
                key={f.id}
                style={{
                  position: 'absolute',
                  top: 4,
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
  capAnchor: {
    position: 'absolute',
    top: -10,
    left: 0,
    right: 0,
    height: 18,
    zIndex: 12,
  },
  capVisual: {
    width: '100%',
    height: 18,
    alignItems: 'center',
  },
  swipeStrip: {
    position: 'absolute',
    top: -4,
    left: 6,
    right: 6,
    height: 30,
  },
  burstLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 260,
  },
});
