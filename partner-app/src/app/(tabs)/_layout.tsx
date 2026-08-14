import { Tabs } from 'expo-router';
import { Building2, CalendarDays, FileText, Handshake, Home, User } from 'lucide-react-native';
import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/providers/auth-provider';

/** Active accent + dark chrome for the persistent bottom tab bar. */
const ACTIVE = '#10B981';
const INACTIVE = '#8B93A1';
const BAR_BG = '#121417';
const BAR_BORDER = '#20252C';

/**
 * Native persistent bottom tab bar. Brokers get the full primary set
 * (Dashboard / Listings / Deals / Offers / Profile); SubCity Admins are field
 * operators, so they only see Schedule + Profile (the other tabs are hidden via
 * `href: null`, which keeps the routes navigable but off the bar). Secondary
 * destinations (Notifications, and Schedule for premium brokers) live in the
 * animated menu sheet, not here.
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { broker } = useAuth();
  const isSubcityAdmin = broker?.role === 'subcity_admin';
  const brokerTab = isSubcityAdmin ? null : undefined; // hidden for field operators

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: ACTIVE,
        tabBarInactiveTintColor: INACTIVE,
        tabBarStyle: {
          backgroundColor: BAR_BG,
          borderTopColor: BAR_BORDER,
          borderTopWidth: 1,
          height: 56 + insets.bottom,
          paddingBottom: insets.bottom + 6,
          paddingTop: 8,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600', marginTop: 2 },
        tabBarItemStyle: { paddingTop: 2 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Home size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="listings"
        options={{
          title: 'Listings',
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Building2 size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="deals"
        options={{
          title: 'Deals',
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <Handshake size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="offers"
        options={{
          title: 'Offers',
          href: brokerTab,
          tabBarIcon: ({ color, size }) => <FileText size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Schedule',
          // Only SubCity Admins carry Schedule on the bar; premium brokers reach
          // it from the menu sheet, standard brokers not at all.
          href: isSubcityAdmin ? undefined : null,
          tabBarIcon: ({ color, size }) => <CalendarDays size={size} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => <User size={size} color={color} strokeWidth={2.2} />,
        }}
      />
    </Tabs>
  );
}
