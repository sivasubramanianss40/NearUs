import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { NearUsLogo } from '@/components/ui/NearUsLogo';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

type NearUsPreloaderProps = {
  ready?: boolean;
  minDurationMs?: number;
  onHidden?: () => void;
};

/**
 * Minimal, restrained obsidian preloader aligned with NearUs's visual language.
 * Stays mounted over the root navigator while the initial route hydrates so Home
 * renders cleanly underneath before fading out with zero flicker.
 */
export function NearUsPreloader({
  ready = false,
  minDurationMs = 700,
  onHidden,
}: NearUsPreloaderProps) {
  const reduced = useReducedMotion();

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const markOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const markScale = useRef(new Animated.Value(reduced ? 1 : 0.94)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const minDoneRef = useRef(reduced);
  const fadingRef = useRef(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const tryExit = useRef(() => {
    if (fadingRef.current || !minDoneRef.current || !readyRef.current) return;
    fadingRef.current = true;
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: reduced ? 120 : 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onHidden?.();
    });
  }).current;

  useEffect(() => {
    if (reduced) {
      minDoneRef.current = true;
      tryExit();
      return;
    }

    Animated.parallel([
      Animated.timing(markOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(markScale, {
        toValue: 1,
        damping: 20,
        stiffness: 220,
        mass: 0.8,
        useNativeDriver: true,
      }),
    ]).start();

    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1800,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();

    const timer = setTimeout(() => {
      minDoneRef.current = true;
      tryExit();
    }, minDurationMs);

    return () => {
      clearTimeout(timer);
      loop.stop();
    };
  }, [reduced, minDurationMs, markOpacity, markScale, spin, tryExit]);

  useEffect(() => {
    if (ready) tryExit();
  }, [ready, tryExit]);

  const rotation = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View
      style={[styles.overlay, { opacity: overlayOpacity }]}
      pointerEvents={ready ? 'none' : 'auto'}
    >
      <Animated.View
        style={[
          styles.center,
          { opacity: markOpacity, transform: [{ scale: markScale }] },
        ]}
      >
        <View style={styles.ringStage}>
          {/* Static whisper-thin hairline orbital track */}
          <Svg width={104} height={104} viewBox="0 0 104 104" style={StyleSheet.absoluteFill}>
            <Circle
              cx={52}
              cy={52}
              r={49}
              stroke="rgba(255, 255, 255, 0.08)"
              strokeWidth={1}
              fill="none"
            />
          </Svg>

          {/* Subtle rotating teal arc + orbital dot */}
          {!reduced ? (
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                { transform: [{ rotate: rotation }] },
              ]}
            >
              <Svg width={104} height={104} viewBox="0 0 104 104">
                <Circle
                  cx={52}
                  cy={52}
                  r={49}
                  stroke={colors.accent}
                  strokeOpacity={0.78}
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeDasharray="48 260"
                  fill="none"
                />
                <Circle cx={101} cy={52} r={2.2} fill={colors.accent} />
              </Svg>
            </Animated.View>
          ) : null}

          <NearUsLogo size={54} />
        </View>

        <Text style={styles.wordmark}>NearUs</Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  center: {
    alignItems: 'center',
    gap: 16,
  },
  ringStage: {
    width: 104,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 18,
    fontWeight: '600',
    letterSpacing: -0.3,
    opacity: 0.92,
  },
});
