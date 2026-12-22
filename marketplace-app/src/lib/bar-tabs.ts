/**
 * Which of the tab navigator's routes the floating tab bar draws.
 *
 * Search is a screen of the tab group that is opened from Home's search button, deep links, saved searches and onboarding, never from the
 * bar. It must stay a *visible* tab for the navigator: Expo Router 58 turns `href: null` into `options.hidden`, hands a custom bar only the
 * non-hidden routes, and `replace`s a focused hidden tab with the initial one (`useVisibleTabsWithRedirect`), so `router.push('/search')`
 * bounced straight back to Home. A tab hidden with `tabBarItemStyle: { display: 'none' }` is navigable, and this is how the bar skips it
 * (the same convention React Navigation's own bar follows).
 */
export interface BarTabOptions {
  /** `null` keeps a screen out of the bar (the Inbox while its release flag is off). */
  href?: string | null;
  tabBarItemStyle?: unknown;
}

/** Collapses a React Native style value (object, array, nested arrays, falsy) into one object, later entries winning. */
function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style || typeof style !== 'object') return {};
  if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((acc, part) => ({ ...acc, ...flattenStyle(part) }), {});
  return style as Record<string, unknown>;
}

/** True when the bar should draw an item for a route with these options. */
export function isBarTab(options: BarTabOptions | undefined): boolean {
  if (!options) return true;
  if (options.href === null) return false;
  return flattenStyle(options.tabBarItemStyle).display !== 'none';
}
