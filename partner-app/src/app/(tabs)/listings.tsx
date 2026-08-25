import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Building2, Plus } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ListingCard } from '@/components/listing-card';
import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { Segmented } from '@/components/ui/segmented';
import { EmptyState, LoadingScreen } from '@/components/ui/states';
import { Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';
import { listBrokerListings, renewBrokerListing } from '@/services/listings';
import type { BrokerListing } from '@/types';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'pending_verification', label: 'Pending' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'rented_outside_platform', label: 'Rented' },
  { value: 'sold_outside_platform', label: 'Sold' },
  { value: 'temporarily_closed', label: 'Temp Closed' },
];

export default function Listings() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const params = useLocalSearchParams<{ status?: string }>();
  const [filter, setFilter] = useState(params.status ?? 'all');
  const [items, setItems] = useState<BrokerListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [renewingId, setRenewingId] = useState<string | null>(null);

  const load = useCallback(async (f: string) => {
    const res = await listBrokerListings(f === 'all' ? undefined : f);
    setItems(res.data ?? []);
    setLoading(false);
  }, []);

  const renew = async (id: string) => {
    setRenewingId(id);
    const res = await renewBrokerListing(id);
    setRenewingId(null);
    if (res.error) Alert.alert('Could not renew', res.error);
    else void load(filter);
  };

  useFocusEffect(
    useCallback(() => {
      void load(filter);
    }, [load, filter]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load(filter);
    setRefreshing(false);
  };

  const onFilter = (f: string) => {
    setFilter(f);
    setLoading(true);
    void load(f);
  };

  return (
    <View className="flex-1 bg-neutral-bg" style={{ paddingTop: insets.top + 12 }}>
      <View className="flex-row items-center justify-between px-5 pb-3">
        <Heading level="h1">My Listings</Heading>
        <Pressable
          accessibilityLabel="New listing"
          onPress={() => router.push('/listing/new')}
          className="flex-row items-center gap-1.5 rounded-pill bg-brand-primary px-3.5 py-2"
        >
          <Plus size={16} color={colors.white} strokeWidth={2.5} />
          <Heading level="h3" className="text-[13px] text-white">
            New
          </Heading>
        </Pressable>
      </View>

      <View className="pb-2 pl-5">
        <Segmented options={FILTERS} value={filter} onChange={onFilter} />
      </View>

      {loading ? (
        <LoadingScreen />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ padding: 20, paddingBottom: tabBarHeight, gap: 12, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />}
          renderItem={({ item }) => (
            <ListingCard
              listing={item}
              onPress={() => router.push({ pathname: '/listing/[id]', params: { id: item.id } })}
              onRenew={renew}
              renewing={renewingId === item.id}
            />
          )}
          ListEmptyComponent={
            <EmptyState
              title="No listings yet"
              message="Tap New to publish your first property."
              icon={<Building2 size={24} color={colors.brand.primary} strokeWidth={2} />}
            />
          }
        />
      )}
    </View>
  );
}
