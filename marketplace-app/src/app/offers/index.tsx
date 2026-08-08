import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, Headset, Home, Tag } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/date';
import { groupThousands } from '@/lib/format';
import { fetchMyOffers } from '@/services/supabase/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MyOffer, OfferStatus } from '@/types/offer';

function statusMeta(status: OfferStatus, needsYou: boolean): { label: string; className: string } {
  if (needsYou) return { label: 'Your turn', className: 'bg-gold-bg text-gold' };
  switch (status) {
    case 'awaiting_owner':
      return { label: 'With owner', className: 'bg-card-border text-ink-secondary' };
    case 'awaiting_tenant':
      return { label: 'Awaiting you', className: 'bg-gold-bg text-gold' };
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

function OfferRow({ offer, onPress }: { offer: MyOffer; onPress: () => void }) {
  const colors = useThemeColors();
  const meta = statusMeta(offer.status, offer.status === 'awaiting_tenant');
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
          {groupThousands(offer.currentAmount)} ETB
        </Body>
        <View className="flex-row items-center gap-2">
          <View className={cn('self-start rounded-pill px-2.5 py-1', meta.className.split(' ')[0])}>
            <Caption className={cn('font-semibold', meta.className.split(' ').slice(1).join(' '))}>
              {meta.label}
            </Caption>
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      setOffers(await fetchMyOffers());
    } catch {
      /* keep whatever we had */
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 border-b border-card-border bg-card-bg px-4 pb-3 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          className="bg-neutral-bg"
          icon={<ArrowLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h2">My offers</Heading>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : offers.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Tag size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Heading level="h3" className="text-center">
            No offers yet
          </Heading>
          <Caption className="text-center text-ink-muted">
            Offers you send to owners show up here so you can track and negotiate them.
          </Caption>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 12 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} tintColor={colors.brand.primary} />
          }
        >
          {offers.map((o) => (
            <OfferRow
              key={o.id}
              offer={o}
              onPress={() => router.push({ pathname: '/offers/[id]', params: { id: o.id } })}
            />
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
