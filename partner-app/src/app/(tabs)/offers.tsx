import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { FileText } from 'lucide-react-native';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTabBarHeight } from '@/components/nav/use-tab-bar-height';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { EmptyState, ErrorState, LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb } from '@/lib/format';
import { offerStatusBadge } from '@/lib/offer-state';
import { useThemeColors } from '@/providers/theme-provider';
import { fetchOwnerOffers, type OffersCursor } from '@/services/offers';
import type { OfferFilterBucket, OwnerOffer } from '@/types';

const BUCKETS: { value: OfferFilterBucket; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
];

function OfferCard({ offer, onPress }: { offer: OwnerOffer; onPress: () => void }) {
  const badge = offerStatusBadge(offer.state, offer.ghost, offer.closeReason, offer.backupQueuedAt);
  return (
    <Card className="gap-2" onPress={onPress}>
      <View className="flex-row items-start justify-between gap-2">
        <Body className="flex-1 font-semibold" numberOfLines={1}>
          {offer.tenantName}
        </Body>
        <Badge label={badge.label} tone={badge.tone} />
      </View>
      <Caption numberOfLines={1}>{offer.listingTitle}</Caption>
      <View className="flex-row items-center justify-between">
        <Body className="font-bold text-brand-primary">{formatEtb(offer.currentAmount)}</Body>
        <Caption>
          {offer.occupantCount} occ · move-in{' '}
          {offer.moveInEndDate
            ? `${formatDate(offer.moveInDate)} – ${formatDate(offer.moveInEndDate)}`
            : formatDate(offer.moveInDate)}
        </Caption>
      </View>
      <Caption className="text-ink-muted">Updated {formatDate(offer.updatedAt)}</Caption>
    </Card>
  );
}

export default function Offers() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useTabBarHeight();
  const colors = useThemeColors();
  const params = useLocalSearchParams<{ bucket?: string }>();

  const [bucket, setBucket] = useState<OfferFilterBucket>((params.bucket as OfferFilterBucket) ?? 'all');
  const [items, setItems] = useState<OwnerOffer[]>([]);
  const [cursor, setCursor] = useState<OffersCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Guards against overlapping page fetches (rapid onEndReached firings).
  const loadingMoreRef = useRef(false);

  const load = useCallback(async (b: OfferFilterBucket) => {
    const res = await fetchOwnerOffers(b);
    if (res.error !== null) {
      setError(true);
    } else {
      setItems(res.data.items);
      setCursor(res.data.nextCursor);
      setError(false);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !cursor) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const res = await fetchOwnerOffers(bucket, cursor);
    if (res.error === null) {
      setItems((prev) => [...prev, ...res.data.items]);
      setCursor(res.data.nextCursor);
    }
    loadingMoreRef.current = false;
    setLoadingMore(false);
  }, [bucket, cursor]);

  useFocusEffect(
    useCallback(() => {
      void load(bucket);
    }, [load, bucket]),
  );

  const onBucket = (b: string) => {
    setBucket(b as OfferFilterBucket);
    setLoading(true);
    void load(b as OfferFilterBucket);
  };

  const onRefresh = () => {
    setRefreshing(true);
    void load(bucket);
  };

  const retry = () => {
    setLoading(true);
    void load(bucket);
  };

  return (
    <View className="flex-1 bg-neutral-bg" style={{ paddingTop: insets.top + 12 }}>
      <View className="px-5 pb-3">
        <Heading level="h1">Offers</Heading>
        <Caption className="mt-0.5">Offers from tenants on the listings you manage</Caption>
      </View>
      <View className="pb-2 pl-5">
        <Segmented options={BUCKETS} value={bucket} onChange={onBucket} />
      </View>

      {loading ? (
        <LoadingScreen />
      ) : error && items.length === 0 ? (
        <ErrorState message="Couldn't load offers. Check your connection and try again." onRetry={retry} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ padding: 20, paddingBottom: tabBarHeight, gap: 12, flexGrow: 1 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
          }
          renderItem={({ item }) => (
            <OfferCard offer={item} onPress={() => router.push({ pathname: '/offer/[id]', params: { id: item.id } })} />
          )}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <EmptyState
              title="No offers yet"
              message="When a tenant sends an offer on one of your listings, it shows up here to review and negotiate."
              icon={<FileText size={24} color={colors.brand.primary} strokeWidth={2} />}
            />
          }
          ListFooterComponent={
            loadingMore ? (
              <View className="py-4">
                <ActivityIndicator color={colors.brand.primary} />
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
}
