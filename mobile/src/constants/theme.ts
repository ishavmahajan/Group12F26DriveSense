/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#000000',
    background: '#ffffff',
    backgroundElement: '#F0F0F3',
    backgroundSelected: '#E0E1E6',
    textSecondary: '#60646C',
  },
  dark: {
    text: '#ffffff',
    background: '#000000',
    backgroundElement: '#212225',
    backgroundSelected: '#2E3135',
    textSecondary: '#B0B4BA',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80, web: 72 }) ?? 0;
export const MaxContentWidth = 800;

/** Colors taken from the trip tracker landing screen. */
export const TripColors = {
  background: '#F3F5F7',
  card: '#FFFFFF',
  text: '#151B28',
  muted: '#8B95A8',
  green: '#1B7A48',
  greenSoft: '#E7F6EE',
  stat: '#F3F5F7',
  badge: '#F1F3F5',
  divider: '#EEF1F4',
  avatar: '#F4F6F8',
  avatarBorder: '#E6E9EE',
} as const;

export const DriveColors = {
  background: '#F6F7F2',
  surface: '#FFFFFF',
  text: '#182921',
  secondaryText: '#52685D',
  border: '#DADED7',
  primary: '#176545',
  primarySoft: '#E6F2E9',
  panel: '#182B23',
  panelText: '#EEF8EE',
  panelSecondaryText: '#C3D8CB',
  accent: '#CBF78C',
  accentText: '#172A1E',
} as const;
