import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMenu } from '@/components/nav/menu-provider';
import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { Card } from '@/components/ui/card';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatDate, formatEtb } from '@/lib/format';
import { greeting, tierLabel } from '@/lib/labels';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/providers/theme-provider';
import { getDashboard } from '@/services/broker';
import { publicUrl } from '@/services/storage';
import type { DashboardStats } from '@/types';

export default function Dashboard() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const { broker } = useAuth();
  const { open: openMenu } = useMenu();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const avatarUrl = publicUrl(broker?.avatar_url);
  const initials = (broker?.full_name ?? 'B')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');

  // SubCity Admins have no broker Dashboard — bounce them to their Schedule.
  const isSubcityAdmin = broker?.role === 'subcity_admin';

  const load = useCallback(async () => {
    if (isSubcityAdmin) return;
    const res = await getDashboard();
    if (res.data) setStats(res.data);
  }, [isSubcityAdmin]);

  useFocusEffect(
    useCallback(() => {
      if (isSubcityAdmin) {
        router.replace('/(tabs)/schedule');
        return;
      }
      void load();
    }, [isSubcityAdmin, load, router]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <ScrollView
      className="flex-1 bg-neutral-bg"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: tabBarHeight }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />}
    >
      {/* Header */}
      <View className="flex-row items-start justify-between px-5">
        <View className="flex-1">
          <Heading level="h2">
            {greeting()}, {broker?.full_name?.split(' ')[0] ?? 'Broker'} 👋
          </Heading>
          <Caption className="mt-0.5">
            {tierLabel(broker?.tier)} · {broker?.subcity_name ?? '—'} SubCity
          </Caption>
        </View>
        <Pressable
          accessibilityLabel="Open menu"
          onPress={openMenu}
          className="h-11 w-11 items-center justify-center overflow-hidden rounded-full"
        >
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={{ width: 44, height: 44 }} contentFit="cover" />
          ) : (
            <View className="h-11 w-11 items-center justify-center rounded-full bg-nav-accent">
              <Text className="text-[15px] font-bold text-white">{initials}</Text>
            </View>
          )}
        </Pressable>
      </View>

      {broker?.is_blocked ? (
        <View className="mx-5 mt-4 rounded-field bg-danger-bg p-3">
          <Caption className="font-semibold text-danger">Restricted by City Admin</Caption>
          <Caption className="mt-0.5 text-danger">
            You are restricted from new showing assignments. Contact your SubCity Admin.
          </Caption>
        </View>
      ) : null}

      {/* Commission summary */}
      <SectionLabel>Commission Summary</SectionLabel>
      <View className="gap-3 px-5">
        <View className="flex-row gap-3">
          <SummaryCard label="Total Deals" value={String(stats?.total_deals ?? 0)} />
          <SummaryCard label="Total Received" value={formatEtb(stats?.total_received ?? 0)} accent />
        </View>
        <Card className="flex-row items-center justify-between">
          <Caption className="font-medium text-ink-secondary">Pending Payment</Caption>
          <Heading level="h3" className="text-warning">
            {formatEtb(stats?.pending_payment ?? 0)}
          </Heading>
        </Card>
      </View>

      {/* Deals by status */}
      <SectionLabel>Deals by Status</SectionLabel>
      <View className="flex-row gap-3 px-5">
        <MiniStat label="Pending" value={stats?.deals_pending ?? 0} onPress={() => router.push('/(tabs)/deals?bucket=pending')} />
        <MiniStat label="Active" value={stats?.deals_active ?? 0} onPress={() => router.push('/(tabs)/deals?bucket=active')} />
        <MiniStat label="Paid" value={stats?.deals_paid ?? 0} onPress={() => router.push('/(tabs)/deals?bucket=paid')} />
      </View>

      {/* Listings summary */}
      <SectionLabel>Listings Summary</SectionLabel>
      <View className="flex-row gap-3 px-5">
        <MiniStat label="Active" value={stats?.listings_active ?? 0} onPress={() => router.push('/(tabs)/listings?status=active')} />
        <MiniStat label="Pending" value={stats?.listings_pending ?? 0} onPress={() => router.push('/(tabs)/listings?status=pending_verification')} />
        <MiniStat label="Rejected" value={stats?.listings_rejected ?? 0} onPress={() => router.push('/(tabs)/listings?status=rejected')} />
      </View>

      {/* Recent activity */}
      <SectionLabel>Recent Activity</SectionLabel>
      <View className="gap-2 px-5">
        {stats?.recent_activity?.length ? (
          stats.recent_activity.map((a) => (
            <Card key={a.id} className="flex-row items-center justify-between py-3">
              <View className="flex-1 pr-3">
                <Body className="font-medium" numberOfLines={1}>
                  {a.title}
                </Body>
                {a.body ? (
                  <Caption numberOfLines={1} className="mt-0.5">
                    {a.body}
                  </Caption>
                ) : null}
              </View>
              <Caption>{formatDate(a.created_at)}</Caption>
            </Card>
          ))
        ) : (
          <Caption className="px-1">No recent activity yet.</Caption>
        )}
      </View>
    </ScrollView>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Caption className="mb-2 mt-6 px-5 font-semibold uppercase tracking-wider text-ink-muted">{children}</Caption>
  );
}

function SummaryCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <Card className="flex-1 gap-1">
      <Caption className="font-medium text-ink-secondary">{label}</Caption>
      <Heading level="h3" className={cn(accent && 'text-brand-primary')} numberOfLines={1}>
        {value}
      </Heading>
    </Card>
  );
}

function MiniStat({ label, value, onPress }: { label: string; value: number; onPress: () => void }) {
  return (
    <Card className="flex-1 items-center gap-1 py-4" onPress={onPress}>
      <Heading level="h1" className="text-brand-primary">
        {value}
      </Heading>
      <Caption className="font-medium">{label}</Caption>
    </Card>
  );
}
