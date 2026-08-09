import { Bell, Building2, CalendarDays, FileText, LayoutDashboard, User, Wallet } from 'lucide-react-native';
import type { ComponentType } from 'react';

import type { BrokerContext } from '@/types';

/** Lucide icon shape (avoids depending on lucide's exported type name). */
type NavIcon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export interface NavItem {
  key: string;
  label: string;
  /** Group-less route path (Expo Router resolves `(tabs)` transparently). */
  href: string;
  Icon: NavIcon;
  /** Whether this item is shown for the given broker context. */
  visible: (broker: BrokerContext | null) => boolean;
}

const isSubcityAdmin = (b: BrokerContext | null) => b?.role === 'subcity_admin';
/** Full broker surface (Dashboard / Listings / Offers / Deals) — not field ops. */
const brokerOnly = (b: BrokerContext | null) => !!b && !isSubcityAdmin(b);
/** Schedule is for Premium brokers and SubCity Admins (mirrors legacy tab gating). */
const scheduleVisible = (b: BrokerContext | null) => b?.tier === 'premium' || isSubcityAdmin(b);

/**
 * Single source of truth for the partner-app navigation shell. Consumed by both
 * the desktop sidebar and the mobile drawer so the two never drift.
 */
export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', href: '/', Icon: LayoutDashboard, visible: brokerOnly },
  { key: 'listings', label: 'Listings', href: '/listings', Icon: Building2, visible: brokerOnly },
  { key: 'offers', label: 'Offers', href: '/offers', Icon: FileText, visible: brokerOnly },
  { key: 'deals', label: 'Deals', href: '/deals', Icon: Wallet, visible: brokerOnly },
  { key: 'schedule', label: 'Schedule', href: '/schedule', Icon: CalendarDays, visible: scheduleVisible },
  { key: 'notifications', label: 'Notifications', href: '/notifications', Icon: Bell, visible: () => true },
  { key: 'profile', label: 'Profile', href: '/profile', Icon: User, visible: () => true },
];

/** Active-route test: `/` matches only the dashboard; others match by prefix. */
export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function visibleNavItems(broker: BrokerContext | null): NavItem[] {
  return NAV_ITEMS.filter((item) => item.visible(broker));
}
