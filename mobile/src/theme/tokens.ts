/**
 * Foundational design tokens for Health Food Advisor (HFA).
 * Derived from the HFA mobile prototype palette and extended for Stage 1 UI consistency.
 */

export const colors = {
  // Brand & Primary
  primary: '#287A48',
  primaryDark: '#1E5E37',
  primaryLight: '#E8F3EC',

  // Surfaces & Backgrounds
  background: '#F5F8F4',
  surface: '#FFFFFF',
  surfaceMuted: '#EDF3EE',

  // Text
  textPrimary: '#193B29',
  textSecondary: '#68766C',
  textInverse: '#FFFFFF',

  // Borders & Dividers
  border: '#D6E1D7',
  borderSubtle: '#E7EFE8',

  // Semantic Status
  success: '#287A48',
  successLight: '#E8F3EC',
  warning: '#B26A00',
  warningLight: '#FFF4E0',
  error: '#B42318',
  errorLight: '#FEECEB',
  info: '#1D5F8A',
  infoLight: '#E8F3FA',

  // Overlay / Camera
  overlayDark: '#000000',
  overlayButton: '#222222',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 18,
  full: 9999,
} as const;

export const typography = {
  sizes: {
    xs: 12,
    sm: 14,
    md: 15,
    lg: 17,
    xl: 20,
    xxl: 26,
    display: 34,
  },
  weights: {
    regular: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
  },
  lineHeights: {
    tight: 20,
    normal: 22,
    relaxed: 26,
  },
} as const;

export const shadows = {
  card: {
    shadowColor: '#193B29',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
} as const;

export const theme = {
  colors,
  spacing,
  radii,
  typography,
  shadows,
} as const;

export type AppTheme = typeof theme;
