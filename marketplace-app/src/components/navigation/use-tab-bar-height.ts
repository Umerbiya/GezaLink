import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Total bar height excluding safe-area (matches the custom tab bar). */
const BAR_HEIGHT = 64;

/**
 * Returns the total height occupied by the custom tab bar (including safe-area
 * bottom inset). Use this to add `paddingBottom` / `contentInset` to scrolling
 * content inside tab screens so nothing is clipped behind the bar.
 */
export function useTabBarHeight(): number {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 0);
  return BAR_HEIGHT + bottomPadding;
}
