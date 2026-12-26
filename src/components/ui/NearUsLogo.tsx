import { Image, type ImageStyle, type StyleProp } from 'react-native';

type Props = {
  size?: number;
  variant?: 'color' | 'mono';
  style?: StyleProp<ImageStyle>;
};

const COLOR_MARK = require('../../../assets/logo-mark.png');
const MONO_MARK = require('../../../assets/logo-mark-mono.png');

export function NearUsLogo({ size = 56, variant = 'color', style }: Props) {
  return (
    <Image
      source={variant === 'mono' ? MONO_MARK : COLOR_MARK}
      style={[{ width: size, height: size }, style]}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="NearUs logo"
    />
  );
}
