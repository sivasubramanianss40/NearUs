import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ScalePressable } from '@/components/ui/Motion';
import { colors, fontFamily, touchTarget } from '@/theme/tokens';

/**
 * Clean, calm architectural canvas — zero hard-edged flat circles or fake blur discs.
 */
export function AmbientCanvas({
  children,
}: {
  children: ReactNode;
  mood?: 'teal' | 'calm' | 'emergency';
}) {
  return <View style={styles.canvas}>{children}</View>;
}

export function GlassActionCircle({
  icon,
  label,
  onPress,
  tint = colors.accent,
  active = false,
  disabled = false,
  style,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  tint?: string;
  active?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <ScalePressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      containerStyle={style}
      style={styles.circleItem}
    >
      <View style={[styles.circleOrb, active && styles.circleOrbActive]}>
        <Ionicons name={icon} size={20} color={tint} />
      </View>
      <Text style={styles.circleLabel} numberOfLines={1}>
        {label}
      </Text>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    backgroundColor: colors.background,
  },
  circleItem: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 62,
    minHeight: touchTarget,
  },
  circleOrb: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleOrbActive: {
    backgroundColor: colors.accentSoft,
    borderColor: 'rgba(45, 212, 191, 0.36)',
  },
  circleLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 11.5,
    fontWeight: '500',
  },
});
