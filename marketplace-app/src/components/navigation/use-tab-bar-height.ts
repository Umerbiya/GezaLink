import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Keep these in sync with the floating custom tab bar (src/components/navigation/tab-bar.tsx).
/** Height of the floating bar pill. */
const BAR_HEIGHT = 58;
/** Minimum gap between the floating bar and the screen bottom. */
const FLOAT_GAP = 12;

/**
 * Returns the total vertical space the floating tab bar occupies from the screen
 * bottom (its lift-off gap + the pill height + a little breathing room). Use this to
 * add `paddingBottom` / `contentInset` to scrolling content so nothing is clipped
 * behind the bar.
 */
export function useTabBarHeight(): number {
  const insets = useSafeAreaInsets();
  const bottomOffset = Math.max(insets.bottom, FLOAT_GAP);
  return bottomOffset + BAR_HEIGHT + FLOAT_GAP;
}
