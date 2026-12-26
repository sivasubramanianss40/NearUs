import Svg, { Circle, Line, Path } from 'react-native-svg';
import type { HeartbeatType } from '@/services/pairing';

type AffectionIconProps = {
  type: Exclude<HeartbeatType, 'custom'>;
  size?: number;
  color: string;
};

/**
 * Minimalist monoline vector icons drawn on a 24x24 optical grid,
 * matching the restrained obsidian + teal NearUs visual language.
 */
export function AffectionIcon({ type, size = 24, color }: AffectionIconProps) {
  switch (type) {
    case 'thinking_of_you':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 19.6C12 19.6 4.2 14.6 4.2 9.1C4.2 6.5 6.2 4.6 8.7 4.6C10.2 4.6 11.4 5.4 12 6.5C12.6 5.4 13.8 4.6 15.3 4.6C17.8 4.6 19.8 6.5 19.8 9.1C19.8 14.6 12 19.6 12 19.6Z"
            fill={color}
            fillOpacity={0.14}
            stroke={color}
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'hug':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 13.2C12 13.2 8.4 10.9 8.4 8.3C8.4 7 9.4 6 10.6 6C11.2 6 11.7 6.3 12 6.9C12.3 6.3 12.8 6 13.4 6C14.6 6 15.6 7 15.6 8.3C15.6 10.9 12 13.2 12 13.2Z"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M4.5 11.8C4.5 15.9 6.6 18.8 10.6 19.8"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
          />
          <Path
            d="M4.5 11.8C4.5 10.5 5.4 9.7 6.3 9.7C6.8 9.7 7.1 10.1 7.1 10.6C7.1 12.6 7.9 14.6 9.8 16"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M19.5 11.8C19.5 15.9 17.4 18.8 13.4 19.8"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
          />
          <Path
            d="M19.5 11.8C19.5 10.5 18.6 9.7 17.7 9.7C17.2 9.7 16.9 10.1 16.9 10.6C16.9 12.6 16.1 14.6 14.2 16"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'kiss':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3.4 12.4C5.4 9.9 7.6 8.2 9.6 8.2C10.7 8.2 11.5 8.8 12 9.5C12.5 8.8 13.3 8.2 14.4 8.2C16.4 8.2 18.6 9.9 20.6 12.4C18.5 15.1 15.6 16.7 12 16.7C8.4 16.7 5.5 15.1 3.4 12.4Z"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M4.8 12.4C7.4 11.7 10 11.9 12 12.6C14 11.9 16.6 11.7 19.2 12.4"
            stroke={color}
            strokeWidth={1.35}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'missing_you':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={5.2} cy={17.2} r={1.5} stroke={color} strokeWidth={1.5} />
          <Circle cx={18.8} cy={17.2} r={1.5} stroke={color} strokeWidth={1.5} />
          <Path
            d="M6.8 16C9.5 12.4 14.5 12.4 17.2 16"
            stroke={color}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          <Path
            d="M12 10.6C12 10.6 9.1 8.6 9.1 6.6C9.1 5.5 9.9 4.7 10.9 4.7C11.5 4.7 11.8 5 12 5.5C12.2 5 12.5 4.7 13.1 4.7C14.1 4.7 14.9 5.5 14.9 6.6C14.9 8.6 12 10.6 12 10.6Z"
            stroke={color}
            strokeWidth={1.45}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'good_morning':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Line x1={3.5} y1={16.8} x2={20.5} y2={16.8} stroke={color} strokeWidth={1.55} strokeLinecap="round" />
          <Path
            d="M7.2 16.8A4.8 4.8 0 0 1 16.8 16.8"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1={12} y1={6.2} x2={12} y2={8.6} stroke={color} strokeWidth={1.55} strokeLinecap="round" />
          <Line x1={6.2} y1={8.8} x2={7.8} y2={10.4} stroke={color} strokeWidth={1.55} strokeLinecap="round" />
          <Line x1={17.8} y1={8.8} x2={16.2} y2={10.4} stroke={color} strokeWidth={1.55} strokeLinecap="round" />
          <Line x1={3.8} y1={13.6} x2={5.4} y2={13.6} stroke={color} strokeWidth={1.4} strokeLinecap="round" />
          <Line x1={18.6} y1={13.6} x2={20.2} y2={13.6} stroke={color} strokeWidth={1.4} strokeLinecap="round" />
        </Svg>
      );

    case 'good_night':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M19.3 14.8A7.6 7.6 0 0 1 9.2 4.7A7.7 7.7 0 1 0 19.3 14.8Z"
            stroke={color}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M16.9 4.5L17.35 5.95L18.8 6.4L17.35 6.85L16.9 8.3L16.45 6.85L15 6.4L16.45 5.95Z"
            fill={color}
          />
        </Svg>
      );
  }
}
