import { Platform } from 'react-native';

export const fontFamily = {
  regular: Platform.OS === 'android' ? 'sans-serif' : undefined,
  medium: Platform.OS === 'android' ? 'sans-serif-medium' : undefined,
  bold: Platform.OS === 'android' ? 'sans-serif' : undefined,
} as const;

export const colors = {
  // Clean deep obsidian canvas — calm, architectural, zero mud
  background: '#09100F',
  backgroundDeep: '#060B0A',
  // Restrained layered dark surfaces with crisp hairlines
  surface: '#101A18',
  surfaceRaised: '#152220',
  surfaceOverlay: '#1B2B28',
  surfaceHero: '#111D1B',
  surfaceDark: '#0C1514',
  input: '#0D1615',
  // Refined muted ambient tints (kept ultra-subtle)
  orbTeal: 'rgba(45, 212, 191, 0.06)',
  orbEmerald: 'rgba(15, 118, 110, 0.07)',
  orbLime: 'rgba(216, 243, 106, 0.04)',
  orbCyan: 'rgba(56, 189, 248, 0.05)',
  // Disciplined brand accents
  accent: '#2DD4BF',
  accentSoft: 'rgba(45, 212, 191, 0.12)',
  accentDeep: '#0F766E',
  lime: '#D8F36A',
  limeSoft: 'rgba(216, 243, 106, 0.12)',
  // Hairline borders (Linear / Apple precision — no fake bright sticker stripes)
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.13)',
  glassSheen: 'rgba(255, 255, 255, 0.10)',
  focusRing: '#2DD4BF',
  focusGlow: 'rgba(45, 212, 191, 0.18)',
  // High-contrast readable text
  text: '#F3F7F6',
  textMuted: '#9DB0AA',
  textSubtle: '#778C86',
  // Restrained emergency semantic tones
  danger: '#D94A4A',
  dangerSoft: 'rgba(217, 74, 74, 0.14)',
  dangerSurface: '#221414',
  dangerBorder: 'rgba(217, 74, 74, 0.34)',
  dangerText: '#F5A3A3',
  // Modal scrim
  scrim: 'rgba(4, 8, 7, 0.78)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  gap: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 12,
  md: 16,
  lg: 20,
  xl: 26,
  pill: 999,
} as const;

export const typography = {
  display: { fontFamily: fontFamily.bold, fontSize: 30, lineHeight: 36, fontWeight: '700' as const, letterSpacing: -0.8 },
  title: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 30, fontWeight: '700' as const, letterSpacing: -0.5 },
  heading: { fontFamily: fontFamily.medium, fontSize: 17, lineHeight: 23, fontWeight: '600' as const, letterSpacing: -0.2 },
  subheading: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 21, fontWeight: '600' as const },
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, fontWeight: '400' as const },
  bodyMuted: { fontFamily: fontFamily.regular, fontSize: 13.5, lineHeight: 20, fontWeight: '400' as const },
  label: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  caption: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, fontWeight: '400' as const },
  kicker: { fontFamily: fontFamily.medium, fontSize: 10.5, lineHeight: 14, fontWeight: '600' as const, letterSpacing: 1.2 },
} as const;

export const motion = {
  fast: 140,
  base: 220,
  slow: 320,
  spring: { damping: 20, stiffness: 280, mass: 0.8 },
  springSoft: { damping: 24, stiffness: 200, mass: 0.9 },
} as const;

export const touchTarget = 48;

export const elevation = {
  card: {
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  floating: {
    shadowColor: '#000000',
    shadowOpacity: 0.34,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
} as const;
