import { Tabs } from 'expo-router';
import { Heart, House, MessageSquare, Search, User } from 'lucide-react-native';

import { CustomTabBar } from '@/components/navigation/tab-bar';
import { unreadBadgeText } from '@/lib/inbox';
import { useInbox } from '@/providers/inbox-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function TabsLayout() {
  const { t } = useTranslation();
  const colors = useThemeColors();
  // S5.6: the Inbox tab ships behind `v2_messaging`; off, the tab is not in the bar (`href: null`).
  const inboxOn = useFlag('v2_messaging');
  const { unread } = useInbox();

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
          tabBarAccessibilityLabel: t('tabs.exploreA11y'),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          // Search is reached from Home's search button (and deep links, saved searches, onboarding), not from the bar: five tabs plus the
          // Add button left each tab about 50 dp wide on a 360 dp phone, too tight for an Amharic label. It must NOT use `href: null`:
          // Expo Router 58 maps that to `hidden`, and a focused hidden tab is `replace`d with Home, so `/search` could never open
          // (v1.3.0 shipped with that bug). `display: 'none'` keeps the tab navigable; the bar skips it (`lib/bar-tabs.ts`) and keeps
          // Home highlighted while it is open.
          tabBarItemStyle: { display: 'none' },
          title: t('tabs.search'),
          tabBarIcon: ({ color, size }) => <Search color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: t('tabs.searchA11y'),
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('tabs.saved'),
          tabBarIcon: ({ color, size }) => <Heart color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: t('tabs.savedA11y'),
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: t('tabs.inbox'),
          href: inboxOn ? undefined : null,
          tabBarBadge: unreadBadgeText(unread) ?? undefined,
          tabBarIcon: ({ color, size }) => <MessageSquare color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: t('tabs.inboxA11y'),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('tabs.account'),
          tabBarIcon: ({ color, size }) => <User color={color} size={size} strokeWidth={2} />,
          tabBarAccessibilityLabel: t('tabs.accountA11y'),
        }}
      />
    </Tabs>
  );
}
