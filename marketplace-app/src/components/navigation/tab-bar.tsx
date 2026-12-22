import { useRouter } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isBarTab } from '@/lib/bar-tabs';
import { isStaffRole } from '@/lib/roles';
import { useAuth } from '@/providers/auth-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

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
  /** A badge on the icon (the Inbox's unread count). */
  tabBarBadge?: string | number;
  /** `null` keeps a screen out of the bar (a tab behind a release flag that is off). */
  href?: string | null;
  /** `{ display: 'none' }` keeps a navigable screen (Search) out of the bar; see `lib/bar-tabs.ts`. */
  tabBarItemStyle?: unknown;
}

interface TabBarDescriptor {
  options: TabBarDescriptorOptions;
}

export interface CustomTabBarProps {
  state: { index: number; routes: TabRoute[] };
  descriptors: Record<string, TabBarDescriptor>;
  // expo-router 58's tab navigator passes `emitter` + `navigateToTab`, not a `navigation` prop.
  emitter: {
    emit: (event: { type: string; target: string; canPreventDefault?: boolean }) => { defaultPrevented: boolean };
  };
  navigateToTab: (routeKey: string) => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────
// Keep BAR_HEIGHT / FLOAT_GAP in sync with `use-tab-bar-height.ts`, which derives
// scroll-content bottom padding from the same two numbers.

/** Minimum touch-target (48 dp per WCAG / Material a11y guidelines). */
const TOUCH_TARGET = 48;

/** Height of the pill tab container — the detached FAB is sized to match it. */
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

/** Gap between the pill tab container and the detached FAB. */
const ROW_GAP = 10;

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

/** Spring config for FAB press bounce. */
const FAB_SPRING = { damping: 12, stiffness: 200, mass: 0.5 };

// ─── Tab Item ─────────────────────────────────────────────────────────────────

interface TabItemProps {
  label: string;
  isFocused: boolean;
  icon: (props: { color: string; size: number }) => React.ReactNode;
  onPress: () => void;
  onLongPress: () => void;
  accessibilityLabel: string;
  badge?: string | number;
}

function TabItem({ label, isFocused, icon, onPress, onLongPress, accessibilityLabel, badge }: TabItemProps) {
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

  const activeColor = colors.brand.primary;
  const inactiveColor = colors.ink.muted;
  const color = isFocused ? activeColor : inactiveColor;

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
      <Animated.View style={animatedIconStyle}>
        {icon({ color, size: 20 })}
        {badge !== undefined && badge !== '' ? (
          <View style={[styles.badge, { backgroundColor: colors.danger }]} accessibilityElementsHidden importantForAccessibility="no">
            <Text style={styles.badgeText}>{badge}</Text>
          </View>
        ) : null}
      </Animated.View>

      <Animated.Text style={[styles.tabLabel, { color }, animatedLabelStyle]} numberOfLines={1}>
        {label}
      </Animated.Text>
    </Pressable>
  );
}

// ─── Detached FAB ─────────────────────────────────────────────────────────────

function DetachedFAB() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const scale = useSharedValue(1);

  const handlePressIn = useCallback(() => {
    scale.set(withSpring(0.9, FAB_SPRING));
  }, [scale]);

  const handlePressOut = useCallback(() => {
    scale.set(withSpring(1, FAB_SPRING));
  }, [scale]);

  const handlePress = useCallback(() => {
    router.push('/my-listings/new');
  }, [router]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return (
    <Animated.View
      style={[
        styles.fab,
        {
          backgroundColor: colors.card.bg,
          borderColor: colors.card.border,
          shadowColor: colors.ink.DEFAULT,
        },
        animatedStyle,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tabs.addListing')}
        accessibilityHint="Navigate to add a new property listing"
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
        style={styles.fabTouchTarget}
      >
        <Plus color={colors.brand.primary} size={24} strokeWidth={2.5} />
      </Pressable>
    </Animated.View>
  );
}

// ─── Main Tab Bar ─────────────────────────────────────────────────────────────

export function CustomTabBar({ state, descriptors, emitter, navigateToTab }: CustomTabBarProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  // Staff (admin, moderator, finance) cannot list, so they get no "Add Listing" affordance. The server refuses their writes either way.
  const { role } = useAuth();

  // Lift the floating row above the home indicator / gesture nav bar.
  const bottomOffset = Math.max(insets.bottom, FLOAT_GAP);

  // A screen the bar does not draw (Search, which Home's button opens; `href: null`) takes no room and no index in the bar. While such a
  // screen is focused, `activeIndex` falls back to 0, so Home stays highlighted.
  const routes = state.routes.filter((r) => isBarTab(descriptors[r.key]?.options));
  const activeIndex = Math.max(
    routes.findIndex((r) => r.key === state.routes[state.index]?.key),
    0,
  );
  const [tabRowWidth, setTabRowWidth] = useState(0);
  const itemWidth = routes.length > 0 ? tabRowWidth / routes.length : 0;

  const onTabRowLayout = useCallback((event: LayoutChangeEvent) => {
    setTabRowWidth(event.nativeEvent.layout.width);
  }, []);

  // Sliding pill indicator that tracks the active tab's position. Narrower than
  // the cell itself, so it's centered within each tab rather than spanning it.
  const indicatorWidth = Math.min(INDICATOR_WIDTH, Math.max(itemWidth - 8, 0));
  const indicatorX = useSharedValue(0);
  useEffect(() => {
    const centeredX = activeIndex * itemWidth + (itemWidth - indicatorWidth) / 2;
    indicatorX.value = withSpring(centeredX, INDICATOR_SPRING);
  }, [activeIndex, itemWidth, indicatorWidth, indicatorX]);

  const animatedIndicatorStyle = useAnimatedStyle(() => ({
    width: indicatorWidth,
    transform: [{ translateX: indicatorX.value }],
  }));

  const renderTab = useCallback(
    (route: TabRoute, index: number) => {
      // Guards against a transient state/descriptor mismatch (e.g. mid Fast-Refresh)
      // throwing and taking down the whole app tree via the root ErrorBoundary.
      const descriptor = descriptors[route.key];
      if (!descriptor) return null;
      const options = descriptor.options;
      const isFocused = activeIndex === index;

      const label =
        typeof options.tabBarLabel === 'string'
          ? options.tabBarLabel
          : typeof options.title === 'string'
            ? options.title
            : route.name;

      const icon = options.tabBarIcon;
      if (!icon) return null;

      const onPress = () => {
        const event = emitter.emit({
          type: 'tabPress',
          target: route.key,
          canPreventDefault: true,
        });
        if (!isFocused && !event.defaultPrevented) {
          navigateToTab(route.key);
        }
      };

      const onLongPress = () => {
        emitter.emit({ type: 'tabLongPress', target: route.key });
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
          badge={options.tabBarBadge}
        />
      );
    },
    [activeIndex, descriptors, emitter, navigateToTab],
  );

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
        {/* Primary pill-shaped tab container. */}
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
                style={[
                  styles.indicator,
                  { backgroundColor: `${colors.ink.muted}26` },
                  animatedIndicatorStyle,
                ]}
              />
            )}
            {routes.map((route, index) => renderTab(route, index))}
          </View>
        </View>

        {/* Detached, circular "Add Listing" FAB — hidden for staff sessions. */}
        {isStaffRole(role) ? null : <DetachedFAB />}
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
    columnGap: ROW_GAP,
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
  badge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 12,
  },
  fab: {
    width: BAR_HEIGHT,
    height: BAR_HEIGHT,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    // Elevated shadow, matching the pill so the two elements read as one family.
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  fabTouchTarget: {
    width: BAR_HEIGHT,
    height: BAR_HEIGHT,
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
