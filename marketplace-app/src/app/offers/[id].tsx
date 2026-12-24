import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfferCard } from '@/components/offers/offer-card';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { formatRelativeTime } from '@/lib/date';
import { offerErrorMessage } from '@/lib/offer-errors';
import { etb } from '@/lib/offers';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { fetchOffer, type OfferDetail } from '@/services/api/offers-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** One offer (S5.2): the card with its buttons, the listing it is on, and every move so far, newest last. */
export default function OfferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t, locale } = useTranslation();
  const [offer, setOffer] = useState<OfferDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (typeof id !== 'string') return;
      if (mode === 'refresh') setRefreshing(true);
      try {
        setOffer(await fetchOffer(id));
        setError(undefined);
      } catch (err) {
        setError(offerErrorMessage(err, t));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id, t],
  );

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('offer.title')} onBack={() => router.back()} />
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 16, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.brand.primary} />}
        >
          {error ? <Caption className="text-danger">{error}</Caption> : null}
          {offer ? (
            <>
              {/* keyed on the last move, so a refresh that brings the other side's reply replaces the card's own copy */}
              <OfferCard key={offer.updated_at} offer={offer} onChange={() => void load('refresh')} />
              <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/listing/[id]', params: { id: offer.listing.id } })}>
                <Body className="font-semibold text-brand-primary">{t('offer.card.viewListing')}</Body>
              </Pressable>

              <View className="gap-2">
                <Caption className="uppercase tracking-widest text-ink-muted">{t('offer.history.title')}</Caption>
                {offer.events.map((e) => (
                  <View key={e.id} className="flex-row items-baseline justify-between gap-3 rounded-field border border-card-border bg-card-bg px-3 py-2.5">
                    <View className="flex-1">
                      <Body className="text-[14px] font-medium">
                        {t(`offer.event.${e.event}` as MessageKey)}
                        {e.amount ? ` · ETB ${etb(e.amount)}` : ''}
                      </Body>
                      <Caption className="text-ink-muted">{e.mine ? t('offer.event.byYou') : e.actor_id ? offer.counterpart.name : t('offer.event.bySystem')}</Caption>
                      {e.note && !/^[a-z_]+$/.test(e.note) ? <Caption>{e.note}</Caption> : null}
                    </View>
                    <Caption className="text-ink-muted">{formatRelativeTime(Date.parse(e.at), locale)}</Caption>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
