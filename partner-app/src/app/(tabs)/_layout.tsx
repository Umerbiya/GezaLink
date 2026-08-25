import { Tabs } from 'expo-router';
import { Building2, CalendarDays, FileText, Handshake, Home, User } from 'lucide-react-native';
import React from 'react';

import { CustomTabBar } from '@/components/nav/tab-bar';
import { useAuth } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';

/**
 * Floating pill tab bar (see `@/components/nav/tab-bar`), tier-aware to stay at 5 items:
 * - SubCity Admins are field operators: Schedule + Account only (everything
 *   else hidden via `href: null`, which keeps the route navigable but off the bar).
 * - Premium brokers run showings, so Schedule replaces Offers on their bar:
 *   Dashboard / Listings / Deals / Schedule / Account. Offers stays reachable
 *   from the Account screen's menu.
 * - Standard/Verified brokers never get showings assigned, so they keep the
 *   original set: Dashboard / Listings / Deals / Offers / Account.
 * Secondary destinations (Notifications) live in the animated menu sheet, not here.
 */
export default function TabsLayout() {
  const { broker } = useAuth();
  const { t } = useI18n();
  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const isPremium = broker?.tier === 'premium';
  const brokerTab = isSubcityAdmin ? null : undefined; // hidden for field operators

  return (
    <Tabs
      tabBar={(props) => <CustomTabBar {...(props as any)} />}
      screenOptions={{
        headerShown: false,
        // The default bar is fully replaced by the floating custom one above.
        tabBarStyle: { display: 'none' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.dashboard'),
          tabBarAccessibilityLabel: t('tabs.dashboardA11y'),
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Home size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="listings"
        options={{
          title: t('tabs.listings'),
          tabBarAccessibilityLabel: t('tabs.listingsA11y'),
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Building2 size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="deals"
        options={{
          title: t('tabs.deals'),
          tabBarAccessibilityLabel: t('tabs.dealsA11y'),
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Handshake size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: t('tabs.schedule'),
          tabBarAccessibilityLabel: t('tabs.scheduleA11y'),
          // SubCity Admins and Premium brokers carry Schedule on the bar;
          // Standard/Verified brokers never get showings assigned, so they don't.
          href: isSubcityAdmin || isPremium ? undefined : null,
          tabBarIcon: ({ color, size }) => <CalendarDays size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="offers"
        options={{
          title: t('tabs.offers'),
          tabBarAccessibilityLabel: t('tabs.offersA11y'),
          // Premium brokers reach Offers from the Account screen instead, to make
          // room for Schedule on their bar.
          href: isSubcityAdmin || isPremium ? null : undefined,
          tabBarIcon: ({ color, size }) => <FileText size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('tabs.account'),
          tabBarAccessibilityLabel: t('tabs.accountA11y'),
          tabBarIcon: ({ color, size }) => <User size={size} color={color} strokeWidth={2.2} />,
        }}
      />
    </Tabs>
  );
}
