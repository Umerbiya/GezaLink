import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, Bell, BellRing } from 'lucide-react-native';
import { useCallback } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/date';
import { useNotifications } from '@/providers/notifications-provider';
import { useThemeColors } from '@/theme/use-theme-colors';

export default function NotificationsScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const {
    notifications,
    unreadCount,
    hydrated,
    pushEnabled,
    pushSupported,
    markRead,
    markAllRead,
    enablePush,
    refresh,
  } = useNotifications();

  // Pull the latest whenever the screen is focused — the source of truth is the
  // server, and (in Expo Go) there is no push to trigger a background refresh.
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const open = (id: string, deepLink: string | null) => {
    markRead(id);
    if (deepLink) router.push(deepLink as Href);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center justify-between px-4 pb-1 pt-2">
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <Heading level="h3">Notifications</Heading>
        </View>
        {unreadCount > 0 ? (
          <Pressable onPress={markAllRead} hitSlop={8} className="pr-2">
            <Caption className="font-semibold text-brand-primary">Mark all read</Caption>
          </Pressable>
        ) : null}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 12 }}>
        {pushSupported && !pushEnabled ? (
            <View className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-4">
              <BellRing size={20} color={colors.brand.primary} strokeWidth={2} />
              <View className="flex-1">
                <Body className="text-[14px] font-semibold">Enable push notifications</Body>
                <Caption className="mt-0.5">Be notified even when the app is closed.</Caption>
              </View>
              <Button label="Enable" size="md" onPress={() => void enablePush()} />
            </View>
          ) : null}

          {hydrated && notifications.length === 0 ? (
            <View className="mt-10 items-center gap-2">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
                <Bell size={26} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <Body className="font-semibold">You&apos;re all caught up</Body>
              <Caption className="text-center">New alerts will appear here.</Caption>
            </View>
          ) : (
            notifications.map((n) => (
              <Pressable
                key={n.id}
                accessibilityRole="button"
                onPress={() => open(n.id, n.deepLink)}
                className={cn(
                  'gap-1 rounded-card border p-4',
                  n.isRead ? 'border-card-border bg-card-bg' : 'border-brand-light bg-brand-tint',
                )}
                style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
              >
                <View className="flex-row items-center gap-2">
                  {!n.isRead ? <View className="h-2 w-2 rounded-full bg-brand-primary" /> : null}
                  <Body className="flex-1 font-semibold" numberOfLines={1}>
                    {n.title}
                  </Body>
                  <Caption>{formatRelativeTime(n.createdAt)}</Caption>
                </View>
                <Caption className="leading-[17px] text-ink-secondary">{n.body}</Caption>
              </Pressable>
            ))
          )}
      </ScrollView>
    </SafeAreaView>
  );
}
