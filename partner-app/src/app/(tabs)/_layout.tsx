import { Stack } from 'expo-router';
import React from 'react';

/**
 * The former bottom-tab group. Navigation chrome now lives in the app-level
 * `<NavShell>` (sidebar / drawer + Add button), so this group is just a plain
 * headerless Stack — the route paths (`/`, `/listings`, `/deals`, `/schedule`,
 * `/profile`) are unchanged. Per-role visibility of each destination is handled
 * by the shared nav config (`components/nav/nav-items.ts`) and the existing
 * `NavigationGate` redirects in the root layout.
 */
export default function TabsLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'none' }} />;
}
