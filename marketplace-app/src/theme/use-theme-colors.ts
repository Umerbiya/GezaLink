import { useColorScheme } from 'nativewind';

import { darkColors, lightColors, type ThemeColors } from '@/theme/tokens';

/**
 * The active hex palette for the current color scheme. Use this anywhere a color must be
 * passed as a value rather than a class — Lucide `color`, gradient stops, `RefreshControl`
 * tint, etc. Re-renders when the scheme changes.
 */
export function useThemeColors(): ThemeColors {
  const { colorScheme } = useColorScheme();
  return colorScheme === 'dark' ? darkColors : lightColors;
}
