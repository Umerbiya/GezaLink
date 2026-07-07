import { Tabs } from 'expo-router';
import { Heart, House, Search, User } from 'lucide-react-native';

import { CustomTabBar } from '@/components/navigation/tab-bar';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function TabsLayout() {
  const { t } = useTranslation();
  const colors = useThemeColors();

  return (
    <Tabs
      tabBar={(props) => <CustomTabBar {...(props as any)} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand.primary,
        tabBarInactiveTintColor: colors.ink.muted,
        // Hide the default tab bar — our custom one is absolutely positioned
        tabBarStyle: { display: 'none' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.explore'),
          tabBarIcon: ({ color, size }) => <House color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: 'Explore properties',
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: t('tabs.search'),
          tabBarIcon: ({ color, size }) => <Search color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: 'Search listings',
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('tabs.saved'),
          tabBarIcon: ({ color, size }) => <Heart color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: 'Saved listings',
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('tabs.account'),
          tabBarIcon: ({ color, size }) => <User color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: 'Account settings',
        }}
      />
    </Tabs>
  );
}
