import { useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ReturnKeyTypeOptions,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, elevation, fontFamily, motion, radius, spacing, touchTarget, typography } from '@/theme/tokens';
import { PulseDot, ScalePressable } from '@/components/ui/Motion';

export function SurfaceCard({
  children,
  tone = 'default',
  style,
}: {
  children: ReactNode;
  tone?: 'default' | 'raised' | 'accent' | 'danger' | 'hero';
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.card,
        tone === 'raised' && styles.cardRaised,
        tone === 'accent' && styles.cardAccent,
        tone === 'danger' && styles.cardDanger,
        tone === 'hero' && styles.cardHero,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function ModernButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'lime' | 'secondary' | 'danger' | 'ghost';
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const isLightFill = variant === 'primary' || variant === 'lime';
  const isDisabledLight = isLightFill && disabled && !loading;
  const textColor = isDisabledLight
    ? '#B8CAC5'
    : isLightFill
      ? '#061412'
      : variant === 'danger'
        ? colors.dangerText
        : colors.text;

  return (
    <ScalePressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      containerStyle={style}
      style={[
        styles.btn,
        variant === 'primary' && styles.btnPrimary,
        variant === 'lime' && styles.btnLime,
        variant === 'secondary' && styles.btnSecondary,
        variant === 'danger' && styles.btnDanger,
        variant === 'ghost' && styles.btnGhost,
        isDisabledLight && styles.btnDisabledLight,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={isLightFill ? colors.background : colors.accent} />
      ) : (
        <View style={styles.btnInner}>
          {icon ? <Ionicons name={icon} size={18} color={textColor} /> : null}
          <Text style={[styles.btnLabel, { color: textColor }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
    </ScalePressable>
  );
}

export function FocusInput({
  label,
  icon,
  helperText,
  secureTextEntry,
  containerStyle,
  inputRef,
  style,
  onFocus,
  onBlur,
  ...rest
}: TextInputProps & {
  label?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  helperText?: string;
  containerStyle?: StyleProp<ViewStyle>;
  inputRef?: React.RefObject<TextInput>;
  returnKeyType?: ReturnKeyTypeOptions;
}) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(!!secureTextEntry);
  const ringAnim = useRef(new Animated.Value(0)).current;

  const setFocus = (next: boolean) => {
    setFocused(next);
    Animated.timing(ringAnim, { toValue: next ? 1 : 0, duration: motion.fast, useNativeDriver: false }).start();
  };

  const borderColor = ringAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.borderStrong, colors.focusRing],
  });

  return (
    <View style={[styles.fieldWrap, containerStyle]}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      <View style={[styles.focusHalo, focused && styles.focusHaloActive]}>
        <Animated.View style={[styles.inputBox, { borderColor }]}>
          {icon ? <Ionicons name={icon} size={18} color={focused ? colors.accent : colors.textSubtle} style={styles.inputIcon} /> : null}
          <TextInput
            {...rest}
            ref={inputRef}
            secureTextEntry={secureTextEntry ? hidden : false}
            placeholderTextColor={colors.textSubtle}
            accessibilityLabel={rest.accessibilityLabel ?? label}
            onFocus={(event) => { setFocus(true); onFocus?.(event); }}
            onBlur={(event) => { setFocus(false); onBlur?.(event); }}
            style={[styles.input, rest.multiline && styles.inputMultiline, style]}
          />
          {secureTextEntry ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
              onPress={() => setHidden((prev) => !prev)}
              style={styles.passwordToggle}
              hitSlop={6}
            >
              <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </Animated.View>
      </View>
      {helperText ? <Text style={styles.helperText}>{helperText}</Text> : null}
    </View>
  );
}

export function StatusPill({
  label,
  tone = 'neutral',
  pulse = false,
}: {
  label: string;
  tone?: 'neutral' | 'accent' | 'lime' | 'danger';
  pulse?: boolean;
}) {
  const dotColor = tone === 'accent' ? colors.accent : tone === 'lime' ? colors.lime : tone === 'danger' ? colors.danger : colors.textSubtle;
  const textColor = tone === 'lime' ? colors.lime : tone === 'danger' ? colors.dangerText : tone === 'accent' ? colors.accent : colors.text;

  return (
    <View
      style={[
        styles.pill,
        tone === 'accent' && styles.pillAccent,
        tone === 'lime' && styles.pillLime,
        tone === 'danger' && styles.pillDanger,
      ]}
    >
      {pulse ? <PulseDot color={dotColor} size={6} /> : <View style={[styles.staticDot, { backgroundColor: dotColor }]} />}
      <Text style={[styles.pillText, { color: textColor }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function SectionHeader({
  kicker,
  title,
  subtitle,
  right,
}: {
  kicker?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <View style={styles.headerRow}>
      <View style={styles.headerCopy}>
        {kicker ? <Text style={styles.kicker}>{kicker}</Text> : null}
        <Text style={styles.screenTitle}>{title}</Text>
        {subtitle ? <Text style={styles.screenSubtitle}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...elevation.card,
  },
  cardRaised: { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong },
  cardAccent: { backgroundColor: colors.surface, borderColor: 'rgba(45, 212, 191, 0.34)' },
  cardDanger: { backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder },
  cardHero: {
    backgroundColor: colors.surfaceHero,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    ...elevation.card,
  },
  btn: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  btnPrimary: { backgroundColor: colors.accent },
  btnLime: { backgroundColor: colors.lime },
  btnDisabledLight: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    opacity: 1,
  },
  btnSecondary: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.borderStrong },
  btnDanger: { backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.dangerBorder },
  btnGhost: { backgroundColor: 'transparent', minHeight: touchTarget },
  btnLabel: { fontFamily: fontFamily.medium, fontSize: 15, fontWeight: '600', letterSpacing: -0.1 },
  fieldWrap: { gap: spacing.sm },
  fieldLabel: { color: colors.textMuted, ...typography.label },
  focusHalo: { borderRadius: radius.md + 3, padding: 2, borderWidth: 2, borderColor: 'transparent' },
  focusHaloActive: { borderColor: colors.focusGlow },
  inputBox: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    backgroundColor: colors.input,
    paddingHorizontal: spacing.md,
  },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, fontFamily: fontFamily.regular, color: colors.text, fontSize: 15.5, minHeight: 46, paddingVertical: 10 },
  inputMultiline: { minHeight: 92, textAlignVertical: 'top', paddingTop: 12 },
  passwordToggle: { minWidth: touchTarget, minHeight: touchTarget, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  helperText: { color: colors.textSubtle, ...typography.caption },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillAccent: { backgroundColor: colors.accentSoft, borderColor: 'rgba(45, 212, 191, 0.28)' },
  pillLime: { backgroundColor: colors.limeSoft, borderColor: 'rgba(216, 243, 106, 0.30)' },
  pillDanger: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerBorder },
  staticDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: fontFamily.medium, fontSize: 10, fontWeight: '600', letterSpacing: 1.0 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.gap },
  headerCopy: { flex: 1, gap: 4 },
  headerRight: { paddingTop: 2 },
  kicker: { color: colors.accent, ...typography.kicker },
  screenTitle: { color: colors.text, ...typography.display },
  screenSubtitle: { color: colors.textMuted, ...typography.bodyMuted, marginTop: 2 },
});
