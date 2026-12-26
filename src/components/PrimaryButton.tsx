import type { ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text } from 'react-native';
import { colors, radius, spacing } from '@/theme/tokens';

type Props = { children: ReactNode; onPress: () => void; loading?: boolean; disabled?: boolean; variant?: 'primary' | 'quiet' };

export function PrimaryButton({ children, onPress, loading = false, disabled = false, variant = 'primary' }: Props) {
  const quiet = variant === 'quiet';
  return (
    <Pressable accessibilityRole="button" disabled={disabled || loading} onPress={onPress} style={({ pressed }) => [styles.button, quiet && styles.quiet, (disabled || loading) && styles.disabled, pressed && styles.pressed]}>
      {loading ? <ActivityIndicator color={quiet ? colors.accent : colors.background} /> : <Text style={[styles.label, quiet && styles.quietLabel]}>{children}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 54, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent, borderRadius: radius.md, paddingHorizontal: spacing.lg },
  quiet: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  disabled: { opacity: 0.55 },
  pressed: { transform: [{ scale: 0.985 }] },
  label: { color: colors.background, fontSize: 15, fontWeight: '800', fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  quietLabel: { color: colors.text },
});
