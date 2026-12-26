import { Text } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { colors, fontFamily } from '@/theme/tokens';

// Sleek compact 5×7 NDot / Doto-inspired glyph map
const GLYPHS: Record<string, string[]> = {
  A: ['00100', '01010', '10001', '10001', '11111', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01110', '10001', '10000', '01110', '00001', '10001', '01110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  ' ': ['00', '00', '00', '00', '00', '00', '00'],
};

type Props = {
  text: string;
  color?: string;
  dotSize?: number;
  maxWidth?: number;
  letterSpacingCols?: number;
};

export function DotMatrixText({
  text,
  color = colors.text,
  dotSize = 3.0,
  maxWidth = 175,
  letterSpacingCols = 1.25,
}: Props) {
  const upper = text.trim().toUpperCase();
  if (!upper) return null;

  const chars = Array.from(upper);
  if (chars.some((ch) => !GLYPHS[ch])) {
    return (
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          fontFamily: fontFamily.bold,
          color,
          fontSize: 24,
          lineHeight: 28,
          fontWeight: '700',
          letterSpacing: 1.2,
        }}
      >
        {text.trim()}
      </Text>
    );
  }

  const gap = dotSize * 0.26;
  const step = dotSize + gap;
  const r = dotSize * 0.43;

  let totalCols = 0;
  chars.forEach((ch, idx) => {
    totalCols += GLYPHS[ch][0].length;
    if (idx < chars.length - 1) totalCols += letterSpacingCols;
  });

  const vbW = totalCols * step;
  const vbH = 7 * step;
  const scale = vbW > maxWidth ? maxWidth / vbW : 1;
  const renderW = vbW * scale;
  const renderH = vbH * scale;

  const dots: { x: number; y: number; key: string }[] = [];
  let cursor = 0;
  chars.forEach((ch, ci) => {
    const grid = GLYPHS[ch];
    const cols = grid[0].length;
    for (let row = 0; row < grid.length; row++) {
      for (let col = 0; col < cols; col++) {
        if (grid[row][col] === '1') {
          dots.push({
            x: (cursor + col) * step + r + gap * 0.15,
            y: row * step + r + gap * 0.15,
            key: `${ci}-${row}-${col}`,
          });
        }
      }
    }
    cursor += cols + letterSpacingCols;
  });

  return (
    <Svg
      width={renderW}
      height={renderH}
      viewBox={`0 0 ${vbW} ${vbH}`}
      accessibilityRole="header"
      accessibilityLabel={text.trim()}
      style={{ marginTop: 3, marginBottom: 4 }}
    >
      {dots.map((dot) => (
        <Circle key={dot.key} cx={dot.x} cy={dot.y} r={r} fill={color} fillOpacity={0.96} />
      ))}
    </Svg>
  );
}
