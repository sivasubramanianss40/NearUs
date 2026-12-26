import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

const HEART_D =
  'M12 20.2C12 20.2 3.8 14.9 3.8 9C3.8 6.2 6 4.2 8.6 4.2C10.2 4.2 11.4 5 12 6.2C12.6 5 13.8 4.2 15.4 4.2C18 4.2 20.2 6.2 20.2 9C20.2 14.9 12 20.2 12 20.2Z';

export type PairingBondMode = 'idle' | 'creating' | 'waiting' | 'paired';

type Props = {
  mode?: PairingBondMode;
  compact?: boolean;
  caption?: string;
};

/**
 * Minimal, emotionally warm living animation representing two people bonding in NearUs.
 * Uses GPU-only transform + opacity animations and respects Reduce Motion.
 */
export function PairingBond({ mode = 'idle', compact = false, caption }: Props) {
  const reduced = useReducedMotion();
  const drift = useRef(new Animated.Value(0)).current;
  const ripple = useRef(new Animated.Value(0)).current;
  const heartPulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reduced) {
      drift.setValue(mode === 'paired' ? 1 : 0);
      ripple.setValue(0);
      heartPulse.setValue(1);
      return;
    }

    const driftDuration = mode === 'creating' ? 760 : mode === 'waiting' ? 1600 : 2100;
    const driftLoop = mode === 'paired'
      ? Animated.spring(drift, { toValue: 1, damping: 16, stiffness: 180, useNativeDriver: true })
      : Animated.loop(
          Animated.sequence([
            Animated.timing(drift, { toValue: 1, duration: driftDuration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
            Animated.timing(drift, { toValue: 0, duration: driftDuration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          ]),
        );

    const rippleLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(ripple, { toValue: 1, duration: mode === 'creating' ? 1100 : 2400, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(ripple, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );

    const heartLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(heartPulse, { toValue: mode === 'creating' ? 1.24 : 1.14, duration: mode === 'creating' ? 420 : 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(heartPulse, { toValue: 0.96, duration: mode === 'creating' ? 420 : 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );

    driftLoop.start();
    if (mode !== 'idle') rippleLoop.start();
    heartLoop.start();

    return () => {
      driftLoop.stop();
      rippleLoop.stop();
      heartLoop.stop();
    };
  }, [mode, reduced, drift, ripple, heartPulse]);

  const span = compact ? 38 : 58;
  const pullDist = mode === 'paired' ? span - 14 : mode === 'creating' ? 22 : 12;

  const leftTx = drift.interpolate({
    inputRange: [0, 1],
    outputRange: [-span, -span + pullDist],
  });
  const rightTx = drift.interpolate({
    inputRange: [0, 1],
    outputRange: [span, span - pullDist],
  });

  const stageH = compact ? 42 : 68;
  const nodeSize = compact ? 10 : 13;
  const haloSize = compact ? 22 : 30;
  const heartSize = compact ? 14 : 18;

  const defaultCaption = mode === 'creating'
    ? 'Creating your private code…'
    : mode === 'waiting'
      ? 'Waiting for your person to join…'
      : mode === 'paired'
        ? 'Connected in your private space'
        : 'Two worlds, one quiet space';

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <View style={[styles.stage, { height: stageH }]}>
        {/* Expanding gentle signal ripple */}
        {!reduced && mode !== 'idle' ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.ripple,
              {
                width: compact ? 32 : 46,
                height: compact ? 32 : 46,
                borderRadius: compact ? 16 : 23,
                opacity: ripple.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
                transform: [{ scale: ripple.interpolate({ inputRange: [0, 1], outputRange: [0.7, 2.3] }) }],
              },
            ]}
          />
        ) : null}

        {/* Delicate connecting dashed bridge */}
        <Svg width={span * 2 + 16} height={6} viewBox={`0 0 ${span * 2 + 16} 6`}>
          <Line
            x1={8}
            y1={3}
            x2={span * 2 + 8}
            y2={3}
            stroke={mode === 'waiting' || mode === 'paired' ? 'rgba(45, 212, 191, 0.44)' : 'rgba(220, 230, 226, 0.22)'}
            strokeWidth={1.25}
            strokeDasharray="3 5"
          />
        </Svg>

        {/* Left node — You */}
        <Animated.View
          style={[
            styles.nodeCenter,
            { transform: [{ translateX: leftTx }] },
          ]}
        >
          <View
            style={[
              styles.nodeHaloSelf,
              { width: haloSize, height: haloSize, borderRadius: haloSize / 2 },
            ]}
          />
          <View
            style={[
              styles.nodeSelf,
              { width: nodeSize, height: nodeSize, borderRadius: nodeSize / 2 },
            ]}
          />
        </Animated.View>

        {/* Right node — Your partner */}
        <Animated.View
          style={[
            styles.nodeCenter,
            { transform: [{ translateX: rightTx }] },
          ]}
        >
          <View
            style={[
              styles.nodeHaloPartner,
              { width: haloSize, height: haloSize, borderRadius: haloSize / 2 },
            ]}
          />
          <View
            style={[
              styles.nodePartner,
              { width: nodeSize, height: nodeSize, borderRadius: nodeSize / 2 },
            ]}
          />
        </Animated.View>

        {/* Center breathing heart spark */}
        <Animated.View
          style={[
            styles.heartCore,
            {
              width: compact ? 26 : 36,
              height: compact ? 26 : 36,
              borderRadius: compact ? 13 : 18,
              transform: [{ scale: heartPulse }],
            },
          ]}
        >
          <Svg width={heartSize} height={heartSize} viewBox="0 0 24 24" fill="none">
            <Path
              d={HEART_D}
              fill={mode === 'idle' ? 'rgba(45, 212, 191, 0.22)' : colors.accent}
              stroke={colors.accent}
              strokeWidth={1.6}
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </View>

      {caption !== '' ? (
        <Text style={[styles.caption, compact && styles.captionCompact]}>
          {caption ?? defaultCaption}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  wrapCompact: {
    paddingVertical: 4,
    gap: 4,
  },
  stage: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ripple: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  nodeCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeHaloSelf: {
    position: 'absolute',
    backgroundColor: 'rgba(220, 230, 226, 0.14)',
  },
  nodeSelf: {
    backgroundColor: '#DCE6E2',
    borderWidth: 1.5,
    borderColor: '#09100F',
  },
  nodeHaloPartner: {
    position: 'absolute',
    backgroundColor: 'rgba(45, 212, 191, 0.20)',
  },
  nodePartner: {
    backgroundColor: colors.accent,
    borderWidth: 1.5,
    borderColor: '#09100F',
  },
  heartCore: {
    position: 'absolute',
    backgroundColor: '#0D1917',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 12.5,
    fontWeight: '500',
    letterSpacing: 0.1,
    textAlign: 'center',
  },
  captionCompact: {
    fontSize: 11.5,
  },
});
