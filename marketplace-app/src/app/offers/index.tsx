import { useFocusEffect, useRouter } from 'expo-router';
import { Tag } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfferCard } from '@/components/offers/offer-card';
import { AnimatedItem } from '@/components/ui/animated-item';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { ListScreenHeader } from '@/components/ui/list-screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { offerErrorMessage } from '@/lib/offer-errors';
import { groupByListing } from '@/lib/offers';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { fetchOffers, type OfferBox, type OfferFilter, type OfferView } from '@/services/api/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const BOXES: OfferBox[] = ['made', 'received'];
const FILTERS: ('all' | OfferFilter)[] = ['all', 'open', 'accepted', 'closed'];

/**
 * "My offers" and "Offers received" (S5.2): the offers the signed-in person made (newest move first), and the offers on their listings,
 * grouped by listing so the offers that compete for one listing sit together. Each card carries the buttons that apply to that person.
 */
export default function OffersScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation();
  const [box, setBox] = useState<OfferBox>('made');
  const [filter, setFilter] = useState<'all' | OfferFilter>('all');
  const [items, setItems] = useState<OfferView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      try {
        setItems(await fetchOffers(box, filter === 'all' ? undefined : filter));
        setError(undefined);
      } catch (err) {
        setError(offerErrorMessage(err, t));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [box, filter, t],
  );

  // Back from an offer's screen or a listing: read it all again, so a counter or an acceptance shows.
  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load('initial');
    }, [load]),
  );

  const groups = useMemo(() => (box === 'received' ? groupByListing(items) : null), [box, items]);
  const open = (id: string) => router.push({ pathname: '/offers/[id]', params: { id } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="bg-card-bg">
        <ListScreenHeader title={t('offer.title')} onBack={() => router.back()} />
        <FilterTabBar
          items={BOXES.map((b) => ({ key: b, label: t(`offer.tab.${b}` as MessageKey), count: 0 }))}
          activeKey={box}
          onChange={setBox}
        />
        <FilterTabBar
          items={FILTERS.map((f) => ({ key: f, label: t(`offer.filter.${f}` as MessageKey), count: 0 }))}
          activeKey={filter}
          onChange={setFilter}
        />
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 12, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />}
        >
          <Caption className="text-ink-muted">{t(`offer.subtitle.${box}` as MessageKey)}</Caption>
          {error ? <Caption className="text-danger">{error}</Caption> : null}

          {!error && items.length === 0 ? (
            <EmptyState
              icon={Tag}
              title={t(`offer.empty.${box}.title` as MessageKey)}
              description={t(`offer.empty.${box}.body` as MessageKey)}
              action={box === 'made' ? { label: t('offer.empty.made.cta'), onPress: () => router.push('/') } : undefined}
            />
          ) : groups ? (
            groups.map((g) => (
              <View key={g.listing.id} className="gap-2">
                <View className="flex-row items-baseline justify-between gap-2">
                  <Body className="flex-1 font-semibold" numberOfLines={1}>
                    {g.listing.title}
                  </Body>
                  <Caption selectable className="text-ink-muted">{g.listing.reference_number}</Caption>
                  <Caption className="text-ink-muted">{t('offer.group.count', { count: g.offers.length })}</Caption>
                </View>
                {g.offers.map((o, i) => (
                  <AnimatedItem key={o.id} index={i}>
                    <OfferCard offer={o} showListing={false} onPress={() => open(o.id)} />
                  </AnimatedItem>
                ))}
              </View>
            ))
          ) : (
            items.map((o, i) => (
              <AnimatedItem key={o.id} index={i}>
                <OfferCard offer={o} onPress={() => open(o.id)} />
              </AnimatedItem>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
