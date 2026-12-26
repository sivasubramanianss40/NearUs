import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fontFamily } from '@/theme/tokens';

/**
 * Minimal architectural orbital presence radar matching the Home obsidian + teal palette.
 * Uses GPU-only transform + opacity animations and respects Reduce Motion.
 */
export function OrbitRadar({
  size = 176,
  active = false,
  centerLabel,
  centerSublabel,
  avatarUrl,
}: {
  size?: number;
  active?: boolean;
  centerLabel?: string;
  centerSublabel?: string;
  avatarUrl?: string | null;
}) {
  const reduced = useReducedMotion();
  const spin = useRef(new Animated.Value(0)).current;
  const ripple = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduced) {
      spin.setValue(0);
      ripple.setValue(0);
      return;
    }
    const spinLoop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: active ? 11000 : 22000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const rippleLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(ripple, { toValue: 1, duration: 2800, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(ripple, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    spinLoop.start();
    if (active) rippleLoop.start();
    return () => {
      spinLoop.stop();
      rippleLoop.stop();
    };
  }, [active, reduced, ripple, spin]);

  const outerRing = size;
  const middleRing = Math.round(size * 0.72);
  const coreSize = Math.round(size * 0.46);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <View style={{ width: outerRing, height: outerRing, alignItems: 'center', justifyContent: 'center' }}>
      {active && !reduced ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: middleRing,
            height: middleRing,
            borderRadius: middleRing / 2,
            borderWidth: 1,
            borderColor: colors.accent,
            opacity: ripple.interpolate({ inputRange: [0, 1], outputRange: [0.38, 0] }),
            transform: [{ scale: ripple.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1.48] }) }],
          }}
        />
      ) : null}

      <View
        style={[
          styles.ring,
          {
            width: outerRing,
            height: outerRing,
            borderRadius: outerRing / 2,
            borderColor: active ? 'rgba(45, 212, 191, 0.22)' : 'rgba(255, 255, 255, 0.08)',
          },
        ]}
      />
      <View
        style={[
          styles.ring,
          {
            width: middleRing,
            height: middleRing,
            borderRadius: middleRing / 2,
            borderColor: active ? 'rgba(45, 212, 191, 0.34)' : 'rgba(255, 255, 255, 0.11)',
          },
        ]}
      />

      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: outerRing,
          height: outerRing,
          transform: [{ rotate }],
        }}
      >
        {/* Partner node (NearUs teal) */}
        <View
          style={[
            styles.satelliteTeal,
            { top: -4.5, left: outerRing / 2 - 4.5, backgroundColor: active ? colors.accent : 'rgba(157, 176, 170, 0.55)' },
          ]}
        />
        {/* You node (crisp alabaster) */}
        <View
          style={[
            styles.satelliteSelf,
            { bottom: Math.round(outerRing * 0.15), right: Math.round(outerRing * 0.09) },
          ]}
        />
      </Animated.View>

      <View
        style={[
          styles.core,
          {
            width: coreSize,
            height: coreSize,
            borderRadius: coreSize / 2,
            borderColor: active ? 'rgba(45, 212, 191, 0.42)' : 'rgba(255, 255, 255, 0.12)',
          },
        ]}
      >
        {avatarUrl ? (
          <Image
            source={{ uri: avatarUrl }}
            style={{ width: coreSize - 4, height: coreSize - 4, borderRadius: (coreSize - 4) / 2 }}
          />
        ) : centerLabel ? (
          <View style={styles.centerCopy}>
            <Text
              style={[styles.centerValue, { fontSize: size >= 150 ? 20 : 14 }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {centerLabel}
            </Text>
            {centerSublabel ? (
              <Text style={styles.centerSub} numberOfLines={1}>
                {centerSublabel}
              </Text>
            ) : null}
          </View>
        ) : (
          <Ionicons name="navigate-outline" size={Math.round(coreSize * 0.34)} color={active ? colors.accent : colors.textSubtle} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  satelliteTeal: {
    position: 'absolute',
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  satelliteSelf: {
    position: 'absolute',
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#DCE6E2',
    opacity: 0.85,
  },
  core: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  centerCopy: { alignItems: 'center', paddingHorizontal: 8 },
  centerValue: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  centerSub: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '500',
    marginTop: 1,
    letterSpacing: 0.6,
  },
});
