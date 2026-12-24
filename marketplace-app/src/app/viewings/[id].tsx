import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ViewingCard } from '@/components/viewings/viewing-card';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { formatRelativeTime } from '@/lib/date';
import { viewingErrorMessage } from '@/lib/viewing-errors';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { fetchViewing, type ViewingDetail } from '@/services/api/viewings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** One viewing (S5.3): the card with its buttons, the listing it is on, and every move so far, newest last. A reminder opens this screen. */
export default function ViewingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t, locale } = useTranslation();
  const [viewing, setViewing] = useState<ViewingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (typeof id !== 'string') return;
      if (mode === 'refresh') setRefreshing(true);
      try {
        setViewing(await fetchViewing(id));
        setError(undefined);
      } catch (err) {
        setError(viewingErrorMessage(err, t));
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
      <ScreenHeader title={t('viewing.title')} onBack={() => router.back()} />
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
          {viewing ? (
            <>
              {/* keyed on the last move, so a refresh that brings the other side's reply replaces the card's own copy */}
              <ViewingCard key={viewing.updated_at} viewing={viewing} showListing onChange={() => void load('refresh')} />
              <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/listing/[id]', params: { id: viewing.listing.id } })}>
                <Body className="font-semibold text-brand-primary">{t('viewing.card.viewListing')}</Body>
              </Pressable>

              <View className="gap-2">
                <Caption className="uppercase tracking-widest text-ink-muted">{t('viewing.history.title')}</Caption>
                {viewing.events.map((e) => (
                  <View key={e.id} className="flex-row items-baseline justify-between gap-3 rounded-field border border-card-border bg-card-bg px-3 py-2.5">
                    <View className="flex-1">
                      <Body className="text-[14px] font-medium">{t(`viewing.event.${e.event}` as MessageKey)}</Body>
                      <Caption className="text-ink-muted">{e.mine ? t('viewing.event.byYou') : e.actor_id ? viewing.counterpart.name : t('viewing.event.bySystem')}</Caption>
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
