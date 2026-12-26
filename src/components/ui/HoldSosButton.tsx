import { useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius } from '@/theme/tokens';
import { tapHaptic, warningHaptic } from '@/services/haptics';

const HOLD_MS = 700;

export function HoldSosButton({
  disabled = false,
  loading = false,
  onTrigger,
}: {
  disabled?: boolean;
  loading?: boolean;
  onTrigger: () => void;
}) {
  const fill = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const triggeredRef = useRef(false);

  const startHold = () => {
    if (disabled || loading) return;
    triggeredRef.current = false;
    setHolding(true);
    setHint(false);
    tapHaptic();
    Animated.parallel([
      Animated.timing(fill, { toValue: 1, duration: HOLD_MS, easing: Easing.linear, useNativeDriver: false }),
      Animated.spring(scale, { toValue: 0.975, damping: 18, stiffness: 260, useNativeDriver: true }),
    ]).start();
    timerRef.current = setTimeout(() => {
      triggeredRef.current = true;
      setHolding(false);
      warningHaptic();
      onTrigger();
      fill.setValue(0);
      Animated.spring(scale, { toValue: 1, damping: 16, stiffness: 240, useNativeDriver: true }).start();
    }, HOLD_MS);
  };

  const endHold = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!triggeredRef.current && holding) {
      setHint(true);
    }
    setHolding(false);
    fill.stopAnimation();
    Animated.parallel([
      Animated.timing(fill, { toValue: 0, duration: 160, useNativeDriver: false }),
      Animated.spring(scale, { toValue: 1, damping: 18, stiffness: 240, useNativeDriver: true }),
    ]).start();
  };

  const widthPct = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hold for SOS"
        accessibilityHint="Press and hold for 0.7 seconds to trigger SOS"
        disabled={disabled || loading}
        onPressIn={startHold}
        onPressOut={endHold}
        style={[styles.wrap, (disabled || loading) && styles.disabled]}
      >
        <Animated.View style={[styles.progress, { width: widthPct }]} />
        <View style={styles.content}>
          {loading ? (
            <ActivityIndicator color={colors.text} size="large" />
          ) : (
            <>
              <View style={styles.iconCircle}>
                <Ionicons name="shield-outline" size={26} color={colors.text} />
              </View>
              <Text style={styles.title}>{holding ? 'Keep holding…' : 'Hold for SOS'}</Text>
              <Text style={styles.subtitle}>
                {hint ? 'Hold for 0.7 seconds so accidental taps never trigger SOS' : 'Press and hold 0.7s to activate'}
              </Text>
            </>
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    minHeight: 148,
    borderRadius: radius.xl,
    backgroundColor: colors.danger,
    borderWidth: 1.5,
    borderColor: '#FF7579',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  progress: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#9E2328',
  },
  content: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 6,
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { color: 'rgba(255,255,255,0.88)', fontSize: 13, fontWeight: '500', textAlign: 'center' },
  disabled: { opacity: 0.5 },
});
