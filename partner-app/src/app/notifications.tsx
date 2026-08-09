import { useFocusEffect, useRouter } from 'expo-router';
import { BellOff, CheckCheck } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { Header } from '@/components/ui/header';
import { Screen } from '@/components/ui/screen';
import { EmptyState, LoadingScreen } from '@/components/ui/states';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { listNotifications, markAllNotificationsRead, markNotificationRead } from '@/services/notifications';
import type { AppNotification } from '@/types';

export default function Notifications() {
  const router = useRouter();
  const colors = useThemeColors();
  const { session } = useAuth();
  const uid = session?.user?.id;
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const res = await listNotifications();
    setItems(res.data ?? []);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Live delivery: refresh when a new notification for this broker lands, so the
  // list updates without waiting for a re-focus (and even in Expo Go, where there
  // is no push).
  useEffect(() => {
    if (!uid) return;
    const channel = supabase
      .channel(`notifs:${uid}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'in_app_notifications', filter: `recipient_id=eq.${uid}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [uid, load]);

  const open = async (n: AppNotification) => {
    if (!n.is_read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      void markNotificationRead(n.id);
    }
    if (n.deep_link) router.push(n.deep_link as never);
  };

  const markAll = async () => {
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
    await markAllNotificationsRead();
  };

  return (
    <Screen edges="none">
      <Header
        title="Notifications"
        right={
          items.some((i) => !i.is_read) ? (
            <Pressable onPress={markAll} className="h-9 w-9 items-center justify-center rounded-full active:bg-brand-tint">
              <CheckCheck size={20} color={colors.brand.primary} strokeWidth={2} />
            </Pressable>
          ) : undefined
        }
      />
      {loading ? (
        <LoadingScreen />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ padding: 16, gap: 10, flexGrow: 1 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
              tintColor={colors.brand.primary}
            />
          }
          renderItem={({ item }) => (
            <Card onPress={() => open(item)} className={cn('flex-row gap-3', !item.is_read && 'border-brand-primary/30 bg-brand-tint')}>
              {!item.is_read ? <View className="mt-1.5 h-2 w-2 rounded-full bg-brand-primary" /> : <View className="mt-1.5 h-2 w-2" />}
              <View className="flex-1 gap-0.5">
                <Body className="font-semibold" numberOfLines={1}>
                  {item.title}
                </Body>
                {item.body ? <Caption numberOfLines={2}>{item.body}</Caption> : null}
                <Caption className="mt-0.5">{formatDate(item.created_at)}</Caption>
              </View>
            </Card>
          )}
          ListEmptyComponent={<EmptyState title="No notifications" message="You're all caught up." icon={<BellOff size={24} color={colors.brand.primary} strokeWidth={2} />} />}
        />
      )}
    </Screen>
  );
}
