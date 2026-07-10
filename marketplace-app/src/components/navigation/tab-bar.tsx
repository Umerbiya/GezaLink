import { useRouter } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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

/** Minimum touch-target (48 dp per WCAG / Material a11y guidelines). */
const TOUCH_TARGET = 48;

/** Central FAB diameter. */
const FAB_SIZE = 52;

/** Total bar height (the floating pill), excluding the gap below it. */
const BAR_HEIGHT = 58;

/** Horizontal inset of the floating bar from the screen edges. */
const FLOAT_MARGIN = 16;

/** Minimum gap between the floating bar and the screen bottom / home indicator. */
const FLOAT_GAP = 12;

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
}

function TabItem({ label, isFocused, icon, onPress, onLongPress, accessibilityLabel }: TabItemProps) {
  const colors = useThemeColors();
  const progress = useSharedValue(isFocused ? 1 : 0);

  useEffect(() => {
    progress.value = withSpring(isFocused ? 1 : 0, ICON_SPRING);
  }, [isFocused, progress]);

  const animatedIconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [1, 1.15]) }],
  }));

  const animatedLabelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0.55, 1]),
    transform: [
      { translateY: interpolate(progress.value, [0, 1], [2, 0]) },
      { scale: interpolate(progress.value, [0, 1], [0.92, 1]) },
    ],
  }));

  const animatedDotStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: progress.value }],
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
        {icon({ color, size: 22 })}
      </Animated.View>

      <Animated.Text
        style={[
          styles.tabLabel,
          { color },
          animatedLabelStyle,
        ]}
        numberOfLines={1}
      >
        {label}
      </Animated.Text>

      {/* Active indicator dot */}
      <Animated.View
        style={[
          styles.activeDot,
          { backgroundColor: activeColor },
          animatedDotStyle,
        ]}
      />
    </Pressable>
  );
}

// ─── Center FAB ───────────────────────────────────────────────────────────────

function CenterFAB() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const scale = useSharedValue(1);

  const handlePressIn = useCallback(() => {
    scale.value = withSpring(0.88, FAB_SPRING);
  }, [scale]);

  const handlePressOut = useCallback(() => {
    scale.value = withSpring(1, FAB_SPRING);
  }, [scale]);

  const handlePress = useCallback(() => {
    // Scale pop effect
    scale.value = withSpring(1.08, { ...FAB_SPRING, damping: 8 });
    setTimeout(() => {
      scale.value = withSpring(1, FAB_SPRING);
    }, 120);
    // Push the add-property route without breaking tab state memory
    router.push('/owner/new');
  }, [router, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <View style={styles.fabContainer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('tabs.addListing')}
        accessibilityHint="Navigate to add a new property listing"
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onPress={handlePress}
        style={styles.fabTouchTarget}
      >
        <Animated.View
          style={[
            styles.fab,
            {
              backgroundColor: colors.brand.primary,
              shadowColor: colors.brand.dark,
            },
            animatedStyle,
          ]}
        >
          {/* Subtle inner glow gradient overlay */}
          <View style={[styles.fabGlow, { backgroundColor: 'rgba(255,255,255,0.12)' }]} />
          <Plus color="#FFFFFF" size={26} strokeWidth={2.8} />
        </Animated.View>
      </Pressable>
    </View>
  );
}

// ─── Main Tab Bar ─────────────────────────────────────────────────────────────

export function CustomTabBar({ state, descriptors, navigation }: CustomTabBarProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();

  // Lift the floating bar above the home indicator / screen bottom.
  const bottomOffset = Math.max(insets.bottom, FLOAT_GAP);

  // Split routes into left/right halves around the center FAB
  const routes = state.routes;
  const midIndex = Math.floor(routes.length / 2);
  const leftRoutes = useMemo(() => routes.slice(0, midIndex), [routes, midIndex]);
  const rightRoutes = useMemo(() => routes.slice(midIndex), [routes, midIndex]);

  const renderTab = useCallback(
    (route: (typeof routes)[number], index: number) => {
      const descriptor = descriptors[route.key];
      const options = descriptor.options;
      const isFocused = state.index === index;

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
    },
    [state.index, descriptors, navigation],
  );

  // Animate the bar visibility on mount
  const barOpacity = useSharedValue(0);
  const barTranslateY = useSharedValue(12);
  useEffect(() => {
    barOpacity.value = withTiming(1, { duration: 350 });
    barTranslateY.value = withSpring(0, { damping: 16, stiffness: 120 });
  }, [barOpacity, barTranslateY]);

  const animatedBarStyle = useAnimatedStyle(() => ({
    opacity: barOpacity.value,
    transform: [{ translateY: barTranslateY.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.barOuter,
        { bottom: bottomOffset },
        animatedBarStyle,
      ]}
    >
      {/* Glassmorphism backdrop — a rounded floating pill. */}
      <View
        style={[
          styles.glassBackdrop,
          {
            backgroundColor:
              Platform.OS === 'ios'
                ? `${colors.card.bg}E6` // ~90% opacity for glass effect
                : `${colors.card.bg}F7`, // Slightly more opaque on Android
            borderColor: `${colors.card.border}99`,
          },
        ]}
      />

      <View style={[styles.barInner, { height: BAR_HEIGHT }]}>
        {/* Left tabs */}
        <View style={styles.tabGroup}>
          {leftRoutes.map((route) => {
            const actualIndex = routes.indexOf(route);
            return renderTab(route, actualIndex);
          })}
        </View>

        {/* Center FAB */}
        <CenterFAB />

        {/* Right tabs */}
        <View style={styles.tabGroup}>
          {rightRoutes.map((route) => {
            const actualIndex = routes.indexOf(route);
            return renderTab(route, actualIndex);
          })}
        </View>
      </View>
    </Animated.View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  barOuter: {
    position: 'absolute',
    left: FLOAT_MARGIN,
    right: FLOAT_MARGIN,
    // Elevated shadow so the bar reads as floating above content.
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  glassBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    // iOS-level blur is applied through the semi-transparent background color
    // combined with the natural over-scroll blending. For native blur, the
    // expo-glass-effect module can be layered here when available.
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  tabGroup: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET,
    paddingTop: 6,
    gap: 3,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    marginTop: 1,
  },
  fabContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    width: FAB_SIZE + 16, // extra breathing room
    marginTop: -22, // raise the FAB above the bar
  },
  fabTouchTarget: {
    width: FAB_SIZE + 8,
    height: FAB_SIZE + 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fab: {
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    // Elevated shadow
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 10,
  },
  fabGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderRadius: FAB_SIZE / 2,
    // Top-half glow gradient effect
    opacity: 0.6,
    height: '50%',
  },
});
