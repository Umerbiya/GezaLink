import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { CircleAlert, Headset, Home, RotateCw, Tag } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/ui/empty-state';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/date';
import { formatAmount } from '@/lib/format';
import { offerStatusMeta, splitStatusClasses } from '@/lib/offer-status';
import { fetchMyOffers, type OffersCursor } from '@/services/api/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MyOffer } from '@/types/offer';

function OfferRow({ offer, onPress }: { offer: MyOffer; onPress: () => void }) {
  const colors = useThemeColors();
  const meta = offerStatusMeta(offer.state, offer.ghost, offer.closeReason, 'customer');
  const classes = splitStatusClasses(meta.className);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row gap-3 rounded-card border border-card-border bg-card-bg p-3"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {offer.coverUrl ? (
        <Image
          source={{ uri: offer.coverUrl }}
          style={{ width: 72, height: 72, borderRadius: 12 }}
          contentFit="cover"
          alt={`Photo of ${offer.listingTitle}`}
        />
      ) : (
        <View className="h-[72px] w-[72px] items-center justify-center rounded-[12px] bg-brand-tint">
          <Home size={24} color={colors.brand.primary} strokeWidth={2} />
        </View>
      )}
      <View className="flex-1 justify-between py-0.5">
        <Body className="font-semibold" numberOfLines={1}>
          {offer.listingTitle}
        </Body>
        <Body className="text-[14px] font-bold text-brand-dark">
          {formatAmount(offer.currentAmount)} ETB
        </Body>
        <View className="flex-row items-center gap-2">
          <View className={cn('self-start rounded-pill px-2.5 py-1', classes.pill)}>
            <Caption className={cn('font-semibold', classes.text)}>{meta.label}</Caption>
          </View>
          <Caption className="text-ink-muted">{formatRelativeTime(Date.parse(offer.updatedAt))}</Caption>
        </View>
        {offer.advisorName ? (
          <View className="flex-row items-center gap-1">
            <Headset size={12} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="text-brand-primary" numberOfLines={1}>
              Advisor · {offer.advisorName.trim().split(/\s+/)[0]}
            </Caption>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export default function MyOffersScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const [offers, setOffers] = useState<MyOffer[]>([]);
  const [cursor, setCursor] = useState<OffersCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Distinguishes a genuinely empty list from a failed fetch — without it, a
  // broken RPC silently renders the "No offers yet" empty state (see the offer
  // list RPC signature drift bug).
  const [error, setError] = useState(false);
  // Guards against overlapping page fetches (rapid onEndReached firings).
  const loadingMoreRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const page = await fetchMyOffers();
      setOffers(page.items);
      setCursor(page.nextCursor);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !cursor) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await fetchMyOffers(cursor);
      setOffers((prev) => [...prev, ...page.items]);
      setCursor(page.nextCursor);
    } catch {
      /* keep whatever we had; the cursor is unchanged so a retry is possible */
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor]);

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title="My offers" onBack={() => router.back()} />

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : error && offers.length === 0 ? (
        <EmptyState
          icon={CircleAlert}
          title="Couldn't load your offers"
          description="Something went wrong reaching Gezalink. Check your connection and try again."
          action={{
            label: 'Try again',
            onPress: () => {
              setLoading(true);
              void load('initial');
            },
            leftIcon: <RotateCw size={17} color={colors.white} strokeWidth={2.4} />,
          }}
        />
      ) : offers.length === 0 ? (
        <EmptyState
          icon={Tag}
          title="No offers yet"
          description="Offers you send to owners — and offers your advisor drafts for you to confirm — show up here."
        />
      ) : (
        <FlatList
          data={offers}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={({ item }) => (
            <OfferRow
              offer={item}
              onPress={() => router.push({ pathname: '/offers/[id]', params: { id: item.id } })}
            />
          )}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} tintColor={colors.brand.primary} />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <View className="py-4">
                <ActivityIndicator color={colors.brand.primary} />
              </View>
            ) : null
          }
        />
      )}
    </SafeAreaView>
  );
}
