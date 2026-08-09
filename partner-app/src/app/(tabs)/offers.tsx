import { useFocusEffect, useRouter } from 'expo-router';
import { FileText } from 'lucide-react-native';
import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingScreen } from '@/components/ui/states';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { formatDate, formatEtb } from '@/lib/format';
import { useThemeColors } from '@/providers/theme-provider';
import { fetchOwnerOffers, type OffersCursor } from '@/services/offers';
import type { OfferStatus, OwnerOffer } from '@/types';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

/** Status chip — from the broker's (non-tenant) perspective. `awaiting_owner`
 *  means the ball is in the broker's court, so it reads as an action prompt. */
function statusBadge(status: OfferStatus): { label: string; tone: Tone } {
  switch (status) {
    case 'awaiting_owner':
      return { label: 'Action needed', tone: 'warning' };
    case 'awaiting_tenant':
      return { label: 'Awaiting tenant', tone: 'neutral' };
    case 'accepted':
      return { label: 'Accepted', tone: 'success' };
    case 'declined':
      return { label: 'Declined', tone: 'neutral' };
    case 'withdrawn':
      return { label: 'Withdrawn', tone: 'neutral' };
    case 'auto_declined':
      return { label: 'Closed', tone: 'neutral' };
    case 'fell_through':
      return { label: 'Fell through', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'neutral' };
  }
}

function OfferCard({ offer, onPress }: { offer: OwnerOffer; onPress: () => void }) {
  const badge = statusBadge(offer.status);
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
  const colors = useThemeColors();

  const [items, setItems] = useState<OwnerOffer[]>([]);
  const [cursor, setCursor] = useState<OffersCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Guards against overlapping page fetches (rapid onEndReached firings).
  const loadingMoreRef = useRef(false);

  const load = useCallback(async () => {
    const res = await fetchOwnerOffers();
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
    const res = await fetchOwnerOffers(cursor);
    if (res.error === null) {
      setItems((prev) => [...prev, ...res.data.items]);
      setCursor(res.data.nextCursor);
    }
    loadingMoreRef.current = false;
    setLoadingMore(false);
  }, [cursor]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onRefresh = () => {
    setRefreshing(true);
    void load();
  };

  const retry = () => {
    setLoading(true);
    void load();
  };

  return (
    <View className="flex-1 bg-neutral-bg" style={{ paddingTop: insets.top + 12 }}>
      <View className="px-5 pb-3">
        <Heading level="h1">Offers</Heading>
        <Caption className="mt-0.5">Offers from tenants on the listings you manage</Caption>
      </View>

      {loading ? (
        <LoadingScreen />
      ) : error && items.length === 0 ? (
        <ErrorState message="Couldn't load offers. Check your connection and try again." onRetry={retry} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ padding: 20, gap: 12, flexGrow: 1 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
          }
          renderItem={({ item }) => (
            <OfferCard offer={item} onPress={() => router.push({ pathname: '/offers/[id]', params: { id: item.id } })} />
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
