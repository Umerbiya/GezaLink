import { useCallback, useEffect, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useThemeColors } from '@/providers/theme-provider';

// ─── Types ────────────────────────────────────────────────────────────────────
// Inline the BottomTabBarProps shape from expo-router's vendored bottom-tabs to
// avoid depending on the `@react-navigation/bottom-tabs` package directly.

interface TabRoute {
  key: string;
  name: string;
  params?: object;
}

interface TabBarDescriptorOptions {
  tabBarLabel?: string | ((props: any) => React.ReactNode);
  title?: string;
  tabBarIcon?: (props: any) => React.ReactNode;
  tabBarAccessibilityLabel?: string;
  tabBarItemStyle?: StyleProp<ViewStyle>;
}

interface TabBarDescriptor {
  options: TabBarDescriptorOptions;
}

export interface CustomTabBarProps {
  state: { index: number; routes: TabRoute[] };
  descriptors: Record<string, TabBarDescriptor>;
  navigation: {
    emit: (event: { type: string; target: string; canPreventDefault?: boolean }) => { defaultPrevented: boolean };
    navigate: (name: string, params?: object) => void;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────
// Keep BAR_HEIGHT / FLOAT_GAP in sync with `use-tab-bar-height.ts`, which derives
// scroll-content bottom padding from the same two numbers.

/** Minimum touch-target (48 dp per WCAG / Material a11y guidelines). */
const TOUCH_TARGET = 48;

/** Height of the pill tab container. */
const BAR_HEIGHT = 58;

/** Horizontal inset of the floating row from the screen edges. */
const FLOAT_MARGIN = 16;

/**
 * Max width of the floating row. Phones always use the full width (minus
 * FLOAT_MARGIN); on tablets/large screens the row is capped and centered so the
 * pill doesn't stretch into an unnaturally wide, thin bar.
 */
const NAV_MAX_WIDTH = 480;

/** Minimum gap between the floating row and the screen bottom / home indicator. */
const FLOAT_GAP = 12;

/** Inner padding that frames the tab row inside the pill. */
const PILL_PADDING = 6;

/**
 * Width of the sliding active-tab indicator. Deliberately narrower than a tab
 * cell (which spans the full `itemWidth`) so it hugs the icon/label as a
 * compact pill instead of stretching edge-to-edge into a thin bar.
 */
const INDICATOR_WIDTH = 48;

/**
 * Vertical inset of the indicator from the pill's top/bottom edge. Smaller
 * than PILL_PADDING (which frames the tab row's content) so the indicator
 * reads as a near-square pill rather than a flat, wide strip.
 */
const INDICATOR_INSET_V = 3;

/** Spring config for the sliding active-tab indicator. */
const INDICATOR_SPRING = { damping: 18, stiffness: 220, mass: 0.7 };

/** Spring config for tab icon micro-animations. */
const ICON_SPRING = { damping: 14, stiffness: 180, mass: 0.6 };

/** True if a tab's `tabBarItemStyle` hides it — the shape `href: null` (see the
 * per-tier visibility logic in `(tabs)/_layout.tsx`) compiles down to. Expo Router
 * strips the `href` key itself from descriptor options, so this style flag is the
 * only reliable signal a fully custom tab bar can read to skip a hidden tab. */
function isHiddenByStyle(style: StyleProp<ViewStyle> | undefined): boolean {
  const flat = StyleSheet.flatten(style) as ViewStyle | undefined;
  return flat?.display === 'none';
}

// ─── Tab Item ─────────────────────────────────────────────────────────────────

interface TabItemProps {
  label: string;
  isFocused: boolean;
  icon: (props: { color: string; size: number }) => React.ReactNode;
  onPress: () => void;
  onLongPress: () => void;
  accessibilityLabel: string;
}

function TabItem({ label, isFocused, icon, onPress, onLongPress, accessibilityLabel }: TabItemProps) {
  const colors = useThemeColors();
  const progress = useSharedValue(isFocused ? 1 : 0);

  useEffect(() => {
    progress.value = withSpring(isFocused ? 1 : 0, ICON_SPRING);
  }, [isFocused, progress]);

  const animatedIconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [1, 1.12]) }],
  }));

  const animatedLabelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0.7, 1]),
  }));

  const color = isFocused ? colors.nav.accent : colors.ink.muted;

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.tabItem}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <Animated.View style={animatedIconStyle}>{icon({ color, size: 20 })}</Animated.View>

      <Animated.Text style={[styles.tabLabel, { color }, animatedLabelStyle]} numberOfLines={1}>
        {label}
      </Animated.Text>
    </Pressable>
  );
}

// ─── Main Tab Bar ─────────────────────────────────────────────────────────────

export function CustomTabBar({ state, descriptors, navigation }: CustomTabBarProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();

  // Lift the floating row above the home indicator / gesture nav bar.
  const bottomOffset = Math.max(insets.bottom, FLOAT_GAP);

  // Tier-aware tabs (SubCity Admin / Premium / Standard, see (tabs)/_layout.tsx) hide
  // routes via `href: null`, which only survives as `tabBarItemStyle.display: 'none'`
  // by the time descriptors reach a custom tab bar — filter on that, not `options.href`.
  const routes = state.routes.filter((r) => !isHiddenByStyle(descriptors[r.key]?.options.tabBarItemStyle));
  const [tabRowWidth, setTabRowWidth] = useState(0);
  const itemWidth = routes.length > 0 ? tabRowWidth / routes.length : 0;

  const onTabRowLayout = useCallback((event: LayoutChangeEvent) => {
    setTabRowWidth(event.nativeEvent.layout.width);
  }, []);

  // The focused route can itself be hidden from the bar (e.g. a Premium broker's
  // Offers tab is reached from Profile → Navigation instead) — in that case no
  // visible item is "focused" and the indicator holds its last position.
  const focusedKey = state.routes[state.index]?.key;
  const visibleFocusedIndex = routes.findIndex((r) => r.key === focusedKey);

  // Sliding pill indicator that tracks the active tab's position. Narrower than
  // the cell itself, so it's centered within each tab rather than spanning it.
  const indicatorWidth = Math.min(INDICATOR_WIDTH, Math.max(itemWidth - 8, 0));
  const indicatorX = useSharedValue(0);
  useEffect(() => {
    if (visibleFocusedIndex === -1) return;
    const centeredX = visibleFocusedIndex * itemWidth + (itemWidth - indicatorWidth) / 2;
    indicatorX.value = withSpring(centeredX, INDICATOR_SPRING);
  }, [visibleFocusedIndex, itemWidth, indicatorWidth, indicatorX]);

  const animatedIndicatorStyle = useAnimatedStyle(() => ({
    width: indicatorWidth,
    transform: [{ translateX: indicatorX.value }],
  }));

  // Plain function (not `useCallback`) — this list is tiny (4-6 items) and
  // re-running it every render is cheap, so it doesn't need memoization.
  function renderTab(route: TabRoute, index: number) {
    const descriptor = descriptors[route.key];
    if (!descriptor) return null;
    const options = descriptor.options;
    const isFocused = index === visibleFocusedIndex;

    const label =
      typeof options.tabBarLabel === 'string'
        ? options.tabBarLabel
        : typeof options.title === 'string'
          ? options.title
          : route.name;

    const icon = options.tabBarIcon;
    if (!icon) return null;

    const onPress = () => {
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (!isFocused && !event.defaultPrevented) {
        navigation.navigate(route.name, route.params);
      }
    };

    const onLongPress = () => {
      navigation.emit({ type: 'tabLongPress', target: route.key });
    };

    return (
      <TabItem
        key={route.key}
        label={label}
        isFocused={isFocused}
        icon={icon as TabItemProps['icon']}
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
      />
    );
  }

  // Animate the whole row in on mount.
  const rowOpacity = useSharedValue(0);
  const rowTranslateY = useSharedValue(12);
  useEffect(() => {
    rowOpacity.value = withTiming(1, { duration: 350 });
    rowTranslateY.value = withSpring(0, { damping: 16, stiffness: 120 });
  }, [rowOpacity, rowTranslateY]);

  const animatedRowStyle = useAnimatedStyle(() => ({
    opacity: rowOpacity.value,
    transform: [{ translateY: rowTranslateY.value }],
  }));

  return (
    <View style={[styles.floatingWrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <Animated.View style={[styles.floatingRow, animatedRowStyle]}>
        <View
          style={[
            styles.pill,
            {
              backgroundColor: colors.card.bg,
              borderColor: colors.card.border,
              shadowColor: colors.ink.DEFAULT,
            },
          ]}
        >
          <View style={styles.tabRow} onLayout={onTabRowLayout}>
            {tabRowWidth > 0 && (
              // Muted, translucent highlight — reads as a "lighter gray surface" against
              // the pill's own surface color in both light and dark themes.
              <Animated.View
                style={[styles.indicator, { backgroundColor: `${colors.ink.muted}26` }, animatedIndicatorStyle]}
              />
            )}
            {routes.map((route, index) => renderTab(route, index))}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  // Full-width, non-interactive positioning layer — centers the (possibly narrower)
  // row inside it so the bar doesn't stretch edge-to-edge on tablets/large screens.
  floatingWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  floatingRow: {
    width: '100%',
    maxWidth: NAV_MAX_WIDTH,
    paddingHorizontal: FLOAT_MARGIN,
    flexDirection: 'row',
    alignItems: 'center',
  },
  pill: {
    flex: 1,
    height: BAR_HEIGHT,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: PILL_PADDING,
    justifyContent: 'center',
    // Elevated shadow so the bar reads as floating above content.
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  indicator: {
    position: 'absolute',
    top: INDICATOR_INSET_V,
    bottom: INDICATOR_INSET_V,
    left: 0,
    borderRadius: 999,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET - PILL_PADDING * 2,
    gap: 2,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
});
