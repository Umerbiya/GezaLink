import { useSegments } from 'expo-router';
import React, { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FloatingAddButton } from './floating-add-button';
import { MobileTopBar } from './mobile-top-bar';
import { NavDrawer } from './nav-drawer';
import { Sidebar } from './sidebar';

/** md breakpoint — persistent sidebar at/above, off-canvas drawer below. */
const MD = 768;

/**
 * Route groups that get the persistent navigation chrome. These are the primary
 * destinations (the former tab screens + the Offers section); deep push screens
 * (listing/deal/showing/…) keep their own back-header flow and render bare.
 */
const CHROME_GROUPS = new Set(['(tabs)', 'offers']);

/**
 * App navigation frame. Wraps the root Stack and, on primary destinations,
 * renders the sidebar (≥ md) or a slim top bar + off-canvas drawer (< md), plus
 * the floating Add button. On every other route (auth, onboarding, detail push
 * screens) the chrome is hidden.
 *
 * The wrapper tree is kept structurally stable across all states so `children`
 * (the root navigator) is never unmounted when chrome toggles or the viewport
 * crosses the breakpoint.
 */
export function NavShell({ children }: { children: React.ReactNode }) {
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const showChrome = CHROME_GROUPS.has(segments[0] ?? '');
  const wide = width >= MD;
  const showSidebar = showChrome && wide;
  const showTopBar = showChrome && !wide;

  return (
    <View className="flex-1 flex-row bg-neutral-bg">
      {showSidebar ? <Sidebar /> : null}
      <View className="flex-1">
        {showTopBar ? <MobileTopBar onMenu={() => setDrawerOpen(true)} /> : null}
        <View className="flex-1" style={{ paddingTop: showSidebar ? insets.top : 0 }}>
          {children}
        </View>
      </View>
      {showTopBar ? <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} /> : null}
      {showChrome ? <FloatingAddButton /> : null}
    </View>
  );
}
