import Svg, { Circle, Line, Path } from 'react-native-svg';

export type NavIconName = 'home' | 'orbit' | 'heart' | 'connect' | 'live' | 'settings';

export type NavIconProps = {
  name: NavIconName;
  size?: number;
  color: string;
  active?: boolean;
  cutoutColor?: string;
};

/**
 * Minimalist monoline + subtle duotone navigation icons drawn on a 24x24 optical grid.
 * Matches the stroke weight and restrained NearUs obsidian + teal design system.
 */
export function NavIcon({ name, size = 20, color, active = false, cutoutColor }: NavIconProps) {
  const fill = active ? color : 'none';

  switch (name) {
    case 'home':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4.2 10.6L12 4.2L19.8 10.6V18.2C19.8 19.3 18.9 20.2 17.8 20.2H6.2C5.1 20.2 4.2 19.3 4.2 18.2V10.6Z"
            fill={fill}
            fillOpacity={active ? 0.16 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M10 20.2V15.6C10 14.5 10.9 13.6 12 13.6C13.1 13.6 14 14.5 14 15.6V20.2"
            stroke={color}
            strokeWidth={active ? 1.65 : 1.45}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'orbit':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle
            cx={12}
            cy={12}
            r={8.4}
            stroke={color}
            strokeOpacity={active ? 0.9 : 0.85}
            strokeWidth={active ? 1.6 : 1.45}
          />
          <Circle
            cx={12}
            cy={12}
            r={2.9}
            fill={fill}
            fillOpacity={active ? 0.28 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
          />
          <Circle cx={18.24} cy={6.38} r={2.3} fill={cutoutColor ?? (active ? '#122A27' : '#0E1816')} />
          <Circle cx={18.24} cy={6.38} r={1.65} fill={color} />
        </Svg>
      );

    case 'heart':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 19.2C12 19.2 4.6 14.3 4.6 9.1C4.6 6.6 6.6 4.8 8.9 4.8C10.3 4.8 11.4 5.5 12 6.6C12.6 5.5 13.7 4.8 15.1 4.8C17.4 4.8 19.4 6.6 19.4 9.1C19.4 14.3 12 19.2 12 19.2Z"
            fill={color}
          />
        </Svg>
      );

    case 'connect':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M3.5 8.8C3.5 7.4 4.6 6.3 6 6.3H12.4C13.8 6.3 14.9 7.4 14.9 8.8V15.2C14.9 16.6 13.8 17.7 12.4 17.7H6C4.6 17.7 3.5 16.6 3.5 15.2V8.8Z"
            fill={fill}
            fillOpacity={active ? 0.16 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M14.9 10.5L19.2 7.8C19.8 7.4 20.5 7.9 20.5 8.5V15.5C20.5 16.1 19.8 16.6 19.2 16.2L14.9 13.5"
            fill={fill}
            fillOpacity={active ? 0.12 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'live':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle
            cx={12}
            cy={12}
            r={2.5}
            fill={active ? color : 'none'}
            fillOpacity={active ? 0.35 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
          />
          <Path
            d="M8.4 8.4A5.1 5.1 0 0 0 8.4 15.6M15.6 8.4A5.1 5.1 0 0 1 15.6 15.6"
            stroke={color}
            strokeWidth={active ? 1.7 : 1.5}
            strokeLinecap="round"
          />
          <Path
            d="M5.6 5.6A9.1 9.1 0 0 0 5.6 18.4M18.4 5.6A9.1 9.1 0 0 1 18.4 18.4"
            stroke={color}
            strokeOpacity={active ? 0.9 : 0.72}
            strokeWidth={active ? 1.6 : 1.4}
            strokeLinecap="round"
          />
        </Svg>
      );

    case 'settings':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Line x1={4.5} y1={8.2} x2={8} y2={8.2} stroke={color} strokeWidth={active ? 1.75 : 1.55} strokeLinecap="round" />
          <Line x1={12.2} y1={8.2} x2={19.5} y2={8.2} stroke={color} strokeWidth={active ? 1.75 : 1.55} strokeLinecap="round" />
          <Circle
            cx={10.1}
            cy={8.2}
            r={2.1}
            fill={fill}
            fillOpacity={active ? 0.22 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
          />
          <Line x1={4.5} y1={15.8} x2={11.8} y2={15.8} stroke={color} strokeWidth={active ? 1.75 : 1.55} strokeLinecap="round" />
          <Line x1={16} y1={15.8} x2={19.5} y2={15.8} stroke={color} strokeWidth={active ? 1.75 : 1.55} strokeLinecap="round" />
          <Circle
            cx={13.9}
            cy={15.8}
            r={2.1}
            fill={fill}
            fillOpacity={active ? 0.22 : 0}
            stroke={color}
            strokeWidth={active ? 1.75 : 1.55}
          />
        </Svg>
      );
  }
}
