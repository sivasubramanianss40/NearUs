import { useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily } from '@/theme/tokens';

type AvatarProps = {
  uri?: string | null;
  name?: string | null;
  size: number;
  accent?: boolean;
  borderColor?: string;
  borderWidth?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Circular profile avatar with a guaranteed visible fallback (initial letter or
 * filled person glyph) whenever the image URL is empty or fails to load.
 */
export function Avatar({
  uri,
  name,
  size,
  accent = false,
  borderColor,
  borderWidth = 1,
  style,
}: AvatarProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const cleanUri = typeof uri === 'string' && uri.trim().length > 0 ? uri.trim() : null;
  const showImage = Boolean(cleanUri && cleanUri !== failedUri);
  const initial = typeof name === 'string' && name.trim().length > 0
    ? name.trim().charAt(0).toUpperCase()
    : null;
  const radius = size / 2;
  const resolvedBorder =
    borderColor ?? (accent ? 'rgba(45, 212, 191, 0.42)' : 'rgba(255, 255, 255, 0.16)');
  const fontSize = Math.max(12, Math.round(size * 0.4));
  const iconSize = Math.max(14, Math.round(size * 0.48));

  return (
    <View
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: radius,
          borderWidth,
          borderColor: resolvedBorder,
          backgroundColor: accent ? '#122422' : '#182422',
        },
        style,
      ]}
    >
      {showImage && cleanUri ? (
        <Image
          source={{ uri: cleanUri }}
          style={{ width: '100%', height: '100%' }}
          resizeMode="cover"
          onError={() => setFailedUri(cleanUri)}
        />
      ) : initial ? (
        <Text
          allowFontScaling={false}
          style={[
            styles.initial,
            {
              fontSize,
              color: accent ? colors.accent : '#DCE8E4',
            },
          ]}
        >
          {initial}
        </Text>
      ) : (
        <Ionicons
          name="person"
          size={iconSize}
          color={accent ? colors.accent : '#A9BDB7'}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initial: {
    fontFamily: fontFamily.bold,
    fontWeight: '700',
    includeFontPadding: false,
    textAlign: 'center',
  },
});
