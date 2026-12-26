import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { NavIcon } from '@/components/ui/NavIcon';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

type NearUsPreloaderProps = {
  ready?: boolean;
  minDurationMs?: number;
  onHidden?: () => void;
};

/**
 * Emotional, calm, 60fps obsidian preloader:
 * Two luminous points (you and your partner) drift gently toward each other
 * across a quiet horizon. When they meet, a soft teal heart blooms with a
 * faint ripple before crossfading effortlessly into Home.
 */
export function NearUsPreloader({
  ready = false,
  minDurationMs = 1050,
  onHidden,
}: NearUsPreloaderProps) {
  const reduced = useReducedMotion();

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const wordOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const dotsProgress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const heartScale = useRef(new Animated.Value(reduced ? 1 : 0.65)).current;
  const heartOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const rippleScale = useRef(new Animated.Value(0.6)).current;
  const rippleOpacity = useRef(new Animated.Value(0)).current;

  const minDoneRef = useRef(reduced);
  const fadingRef = useRef(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const tryExit = useRef(() => {
    if (fadingRef.current || !minDoneRef.current || !readyRef.current) return;
    fadingRef.current = true;
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: reduced ? 120 : 320,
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

    const intro = Animated.sequence([
      Animated.parallel([
        Animated.timing(dotsProgress, {
          toValue: 1,
          duration: 620,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(wordOpacity, {
          toValue: 1,
          duration: 480,
          delay: 140,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.parallel([
        Animated.timing(heartOpacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(heartScale, {
          toValue: 1,
          damping: 14,
          stiffness: 200,
          mass: 0.75,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(rippleOpacity, {
            toValue: 0.42,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.parallel([
            Animated.timing(rippleScale, {
              toValue: 1.95,
              duration: 560,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0,
              duration: 560,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
        ]),
      ]),
    ]);

    intro.start();

    // Gentle living heartbeat glow while waiting if boot takes longer.
    const breatheTimer = setTimeout(() => {
      if (fadingRef.current) return;
      Animated.loop(
        Animated.sequence([
          Animated.timing(heartScale, {
            toValue: 1.07,
            duration: 750,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(heartScale, {
            toValue: 1,
            duration: 750,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ).start();
    }, 1000);

    const minTimer = setTimeout(() => {
      minDoneRef.current = true;
      tryExit();
    }, minDurationMs);

    return () => {
      clearTimeout(breatheTimer);
      clearTimeout(minTimer);
      intro.stop();
    };
  }, [
    reduced,
    minDurationMs,
    dotsProgress,
    wordOpacity,
    heartOpacity,
    heartScale,
    rippleScale,
    rippleOpacity,
    tryExit,
  ]);

  useEffect(() => {
    if (ready) tryExit();
  }, [ready, tryExit]);

  const leftDotX = dotsProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-38, 0],
  });
  const rightDotX = dotsProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [38, 0],
  });
  const dotsOpacity = dotsProgress.interpolate({
    inputRange: [0, 0.82, 1],
    outputRange: [1, 1, 0],
  });

  return (
    <Animated.View
      style={[styles.overlay, { opacity: overlayOpacity }]}
      pointerEvents={ready ? 'none' : 'auto'}
    >
      <View style={styles.center}>
        <View style={styles.stage}>
          {/* Quiet horizon hairline */}
          <View style={styles.horizonLine} />

          {/* Soft bloom ripple when both dots meet */}
          <Animated.View
            style={[
              styles.rippleRing,
              {
                opacity: rippleOpacity,
                transform: [{ scale: rippleScale }],
              },
            ]}
          />

          {/* Two drifting souls meeting in the center */}
          <Animated.View
            style={[
              styles.soulDot,
              styles.soulLeft,
              { opacity: dotsOpacity, transform: [{ translateX: leftDotX }] },
            ]}
          />
          <Animated.View
            style={[
              styles.soulDot,
              styles.soulRight,
              { opacity: dotsOpacity, transform: [{ translateX: rightDotX }] },
            ]}
          />

          {/* Blooming solid NearUs teal heart */}
          <Animated.View
            style={[
              styles.heartWrap,
              { opacity: heartOpacity, transform: [{ scale: heartScale }] },
            ]}
          >
            <NavIcon name="heart" size={40} color={colors.accent} active />
          </Animated.View>
        </View>

        <Animated.View style={[styles.copyWrap, { opacity: wordOpacity }]}>
          <Text style={styles.wordmark}>NearUs</Text>
          <Text style={styles.caption}>Closer, every day</Text>
        </Animated.View>
      </View>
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
    gap: 18,
  },
  stage: {
    width: 120,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  horizonLine: {
    position: 'absolute',
    width: 84,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  rippleRing: {
    position: 'absolute',
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  soulDot: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
  },
  soulLeft: {
    backgroundColor: '#EBF4F1',
  },
  soulRight: {
    backgroundColor: colors.accent,
  },
  heartWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyWrap: {
    alignItems: 'center',
    gap: 4,
  },
  wordmark: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  caption: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    letterSpacing: 0.2,
  },
});
