import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing } from '@/theme/tokens';

type Props = { label: string; value: string; onChangeText: (value: string) => void; placeholder: string; secureTextEntry?: boolean; keyboardType?: 'default' | 'email-address'; autoCapitalize?: 'none' | 'sentences' };

export function AuthField(props: Props) {
  const { label, ...inputProps } = props;
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <TextInput {...inputProps} accessibilityLabel={label} placeholderTextColor={colors.textMuted} style={styles.input} autoCorrect={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: '700', fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
  input: { minHeight: 54, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.input, paddingHorizontal: spacing.md, color: colors.text, fontSize: 15, fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined },
});
