import { useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, CircleAlert, Inbox, RotateCw } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useBrokerOwnerGuard } from '@/hooks/use-broker-owner-guard';
import { cn } from '@/lib/cn';
import { formatRelativeTime, formatShortDate } from '@/lib/date';
import { formatAmount } from '@/lib/format';
import { fetchOwnerOffers, type OffersCursor } from '@/services/supabase/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { OfferStatus, OwnerOffer } from '@/types/offer';

function statusMeta(status: OfferStatus, needsYou: boolean): { label: string; className: string } {
  if (needsYou) return { label: 'Action needed', className: 'bg-gold-bg text-gold' };
  switch (status) {
    case 'awaiting_owner':
      return { label: 'Action needed', className: 'bg-gold-bg text-gold' };
    case 'awaiting_tenant':
      return { label: 'Awaiting tenant', className: 'bg-card-border text-ink-secondary' };
    case 'accepted':
      return { label: 'Accepted', className: 'bg-brand-primary text-white' };
    case 'declined':
      return { label: 'Declined', className: 'bg-card-border text-ink-secondary' };
    case 'withdrawn':
      return { label: 'Withdrawn', className: 'bg-card-border text-ink-secondary' };
    case 'auto_declined':
      return { label: 'Closed', className: 'bg-card-border text-ink-secondary' };
    case 'fell_through':
      return { label: 'Fell through', className: 'bg-card-border text-ink-secondary' };
    case 'expired':
      return { label: 'Expired', className: 'bg-card-border text-ink-secondary' };
  }
}

function OwnerOfferRow({ offer, onPress }: { offer: OwnerOffer; onPress: () => void }) {
  const meta = statusMeta(offer.status, offer.status === 'awaiting_owner');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-2 rounded-card border border-card-border bg-card-bg p-4"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Body className="flex-1 font-semibold" numberOfLines={1}>
          {offer.tenantName}
        </Body>
        <View className={cn('rounded-pill px-2.5 py-1', meta.className.split(' ')[0])}>
          <Caption className={cn('font-semibold', meta.className.split(' ').slice(1).join(' '))}>
            {meta.label}
          </Caption>
        </View>
      </View>
      <Caption numberOfLines={1}>{offer.listingTitle}</Caption>
      <View className="flex-row items-center justify-between">
        <Body className="text-[15px] font-bold text-brand-dark">
          {formatAmount(offer.currentAmount)} ETB
        </Body>
        <Caption className="text-ink-muted">
          {offer.occupantCount} occ · move-in{' '}
          {offer.moveInEndDate
            ? `${formatShortDate(offer.moveInDate)}–${formatShortDate(offer.moveInEndDate)}`
            : formatShortDate(offer.moveInDate)}
        </Caption>
      </View>
      <Caption className="text-ink-muted">{formatRelativeTime(Date.parse(offer.updatedAt))}</Caption>
    </Pressable>
  );
}

export default function OwnerOffersScreen() {
  const redirectingBroker = useBrokerOwnerGuard();
  const router = useRouter();
  const colors = useThemeColors();
  const [offers, setOffers] = useState<OwnerOffer[]>([]);
  const [cursor, setCursor] = useState<OffersCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Distinguishes a genuinely empty list from a failed fetch — without it, a
  // broken RPC silently renders the "No offers yet" empty state.
  const [error, setError] = useState(false);
  // Guards against overlapping page fetches (rapid onEndReached firings).
  const loadingMoreRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const page = await fetchOwnerOffers();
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
      const page = await fetchOwnerOffers(cursor);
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

  // Broker sessions are redirected away by the guard above; render nothing meanwhile.
  if (redirectingBroker) return null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 border-b border-card-border bg-card-bg px-4 pb-3 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          className="bg-neutral-bg"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h2">Offers</Heading>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : error && offers.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <CircleAlert size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Heading level="h3" className="text-center">
            Couldn&apos;t load offers
          </Heading>
          <Caption className="text-center text-ink-muted">
            Something went wrong reaching Gezalink. Check your connection and try again.
          </Caption>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setLoading(true);
              void load('initial');
            }}
            className="mt-1 flex-row items-center gap-2 rounded-pill bg-brand-primary px-5 py-2.5"
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <RotateCw size={16} color={colors.white} strokeWidth={2.5} />
            <Body className="font-semibold text-white">Try again</Body>
          </Pressable>
        </View>
      ) : offers.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Inbox size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Heading level="h3" className="text-center">
            No offers yet
          </Heading>
          <Caption className="text-center text-ink-muted">
            When a tenant sends an offer on one of your listings, it shows up here.
          </Caption>
        </View>
      ) : (
        <FlatList
          data={offers}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={({ item }) => (
            <OwnerOfferRow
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
