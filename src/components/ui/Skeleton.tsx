import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, radius, spacing } from '@/theme/tokens';

export function SkeletonBlock({
  width = '100%',
  height = 16,
  borderRadius = radius.sm,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const shimmer = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    if (reduced) {
      shimmer.setValue(0.55);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 0.85, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0.38, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, shimmer]);

  return (
    <Animated.View
      style={[
        { width, height, borderRadius, backgroundColor: colors.surfaceOverlay, opacity: shimmer },
        style,
      ]}
    />
  );
}

function SkeletonCard({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function HomeSkeleton() {
  return (
    <View style={styles.stack}>
      <SkeletonCard>
        <View style={styles.center}>
          <SkeletonBlock width={96} height={96} borderRadius={48} />
          <SkeletonBlock width={140} height={10} />
          <SkeletonBlock width={200} height={28} borderRadius={10} />
          <SkeletonBlock width="84%" height={14} />
          <View style={styles.rowCenter}>
            <SkeletonBlock width={118} height={34} borderRadius={999} />
            <SkeletonBlock width={118} height={34} borderRadius={999} />
          </View>
        </View>
      </SkeletonCard>
      <SkeletonCard>
        <SkeletonBlock width={160} height={18} />
        <View style={styles.grid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <SkeletonBlock key={i} width="47.5%" height={86} borderRadius={radius.md} />
          ))}
        </View>
        <SkeletonBlock width="100%" height={52} borderRadius={radius.md} />
      </SkeletonCard>
      <SkeletonCard>
        <SkeletonBlock width={140} height={18} />
        <SkeletonBlock width="100%" height={50} borderRadius={radius.md} />
      </SkeletonCard>
    </View>
  );
}

export function OrbitSkeleton() {
  return (
    <View style={styles.stack}>
      <View style={styles.mapSkeleton}>
        <View style={styles.mapTopRow}>
          <SkeletonBlock width={128} height={32} borderRadius={16} />
          <SkeletonBlock width={34} height={34} borderRadius={17} />
        </View>
        <View style={styles.mapCenterPin}>
          <SkeletonBlock width={44} height={44} borderRadius={22} />
        </View>
        <View style={styles.mapBottomStrip}>
          <View style={styles.mapStripRow}>
            <SkeletonBlock width={96} height={16} borderRadius={8} />
            <SkeletonBlock width={72} height={12} borderRadius={6} />
          </View>
          <SkeletonBlock width="70%" height={12} borderRadius={6} />
        </View>
      </View>
      <View style={styles.rowGap}>
        <SkeletonBlock width="48%" height={46} borderRadius={14} />
        <SkeletonBlock width="48%" height={46} borderRadius={14} />
      </View>
      <SkeletonCard>
        <SkeletonBlock width={100} height={16} />
        <SkeletonBlock width="100%" height={48} borderRadius={radius.md} />
        <SkeletonBlock width="100%" height={48} borderRadius={radius.md} />
      </SkeletonCard>
    </View>
  );
}

export function MemoriesSkeleton() {
  return (
    <View style={styles.stack}>
      <View style={styles.row}>
        <SkeletonBlock width={140} height={82} borderRadius={radius.lg} />
        <SkeletonBlock width={140} height={82} borderRadius={radius.lg} />
      </View>
      <SkeletonCard>
        <SkeletonBlock width={120} height={18} />
        <SkeletonBlock width="100%" height={90} borderRadius={radius.md} />
        <SkeletonBlock width="100%" height={50} borderRadius={radius.md} />
      </SkeletonCard>
      <SkeletonCard>
        <SkeletonBlock width="100%" height={220} borderRadius={radius.md} />
        <SkeletonBlock width="70%" height={16} />
      </SkeletonCard>
    </View>
  );
}

export function SettingsSkeleton() {
  return (
    <View style={styles.stack}>
      {[0, 1, 2].map((i) => (
        <SkeletonCard key={i}>
          <SkeletonBlock width={130} height={18} />
          <SkeletonBlock width="100%" height={42} />
          <SkeletonBlock width="100%" height={42} />
        </SkeletonCard>
      ))}
    </View>
  );
}

export function EmergencySkeleton() {
  return (
    <View style={styles.stack}>
      <SkeletonBlock width="100%" height={146} borderRadius={radius.xl} />
      <SkeletonBlock width="100%" height={52} borderRadius={radius.md} />
      <SkeletonCard>
        <SkeletonBlock width={150} height={18} />
        <SkeletonBlock width="94%" height={14} />
        <SkeletonBlock width="80%" height={14} />
      </SkeletonCard>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.md, marginTop: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.gap,
  },
  center: { alignItems: 'center', gap: spacing.gap, paddingVertical: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.gap },
  rowCenter: { flexDirection: 'row', gap: spacing.gap, marginTop: spacing.xs },
  rowGap: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  mapSkeleton: {
    height: 336,
    borderRadius: 26,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    justifyContent: 'space-between',
  },
  mapTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mapCenterPin: { alignItems: 'center', justifyContent: 'center' },
  mapBottomStrip: {
    backgroundColor: 'rgba(10, 18, 17, 0.85)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  mapStripRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.gap },
});
