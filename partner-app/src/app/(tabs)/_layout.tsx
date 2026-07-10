import { Tabs } from 'expo-router';
import { Building2, CalendarDays, Handshake, LayoutDashboard, User } from 'lucide-react-native';
import React from 'react';

import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';

export default function TabsLayout() {
  const colors = useThemeColors();
  const { broker } = useAuth();
  const isPremium = broker?.tier === 'premium';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand.primary,
        tabBarInactiveTintColor: colors.ink.muted,
        tabBarStyle: {
          backgroundColor: colors.card.bg,
          borderTopColor: colors.card.border,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Dashboard', tabBarIcon: ({ color, size }) => <LayoutDashboard size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="listings"
        options={{ title: 'Listings', tabBarIcon: ({ color, size }) => <Building2 size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="deals"
        options={{ title: 'Deals', tabBarIcon: ({ color, size }) => <Handshake size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Schedule',
          // Completely absent for Standard / Verified brokers (pr-broker Part 5).
          href: isPremium ? undefined : null,
          tabBarIcon: ({ color, size }) => <CalendarDays size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarIcon: ({ color, size }) => <User size={size} color={color} /> }}
      />
    </Tabs>
  );
}
