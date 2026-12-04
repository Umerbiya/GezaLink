import { useFocusEffect, useRouter } from 'expo-router';
import { CalendarDays } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ViewingCard } from '@/components/viewings/viewing-card';
import { AnimatedItem } from '@/components/ui/animated-item';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { ListScreenHeader } from '@/components/ui/list-screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { viewingErrorMessage } from '@/lib/viewing-errors';
import { formatDay, groupByDay } from '@/lib/viewings';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { fetchViewings, type ViewingBox, type ViewingFilter, type ViewingView } from '@/services/api/viewings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const BOXES: ViewingBox[] = ['made', 'received'];
const FILTERS: ('all' | ViewingFilter)[] = ['open', 'done', 'closed', 'all'];

/**
 * "My viewings" and the lister's "Viewing requests" (S5.3). The open list is in time order (soonest first) and, for the lister, grouped by
 * day like a calendar; the other tabs are the most recently moved first. Each card carries the buttons that apply to that person.
 */
export default function ViewingsScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t, locale } = useTranslation();
  const [box, setBox] = useState<ViewingBox>('made');
  const [filter, setFilter] = useState<'all' | ViewingFilter>('open');
  const [items, setItems] = useState<ViewingView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      try {
        setItems(await fetchViewings(box, filter === 'all' ? undefined : filter));
        setError(undefined);
      } catch (err) {
        setError(viewingErrorMessage(err, t));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [box, filter, t],
  );

  // Back from a viewing's screen or a listing: read it all again, so a confirmation or a reschedule shows.
  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load('initial');
    }, [load]),
  );

  const days = useMemo(() => (filter === 'open' ? groupByDay(items) : null), [filter, items]);
  const open = (id: string) => router.push({ pathname: '/viewings/[id]', params: { id } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="bg-card-bg">
        <ListScreenHeader title={t('viewing.title')} onBack={() => router.back()} />
        <FilterTabBar items={BOXES.map((b) => ({ key: b, label: t(`viewing.tab.${b}` as MessageKey), count: 0 }))} activeKey={box} onChange={setBox} />
        <FilterTabBar items={FILTERS.map((f) => ({ key: f, label: t(`viewing.filter.${f}` as MessageKey), count: 0 }))} activeKey={filter} onChange={setFilter} />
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
          <Caption className="text-ink-muted">{t(`viewing.subtitle.${box}` as MessageKey)}</Caption>
          {error ? <Caption className="text-danger">{error}</Caption> : null}

          {!error && items.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title={t(`viewing.empty.${box}.title` as MessageKey)}
              description={t(`viewing.empty.${box}.body` as MessageKey)}
              action={box === 'made' ? { label: t('viewing.empty.made.cta'), onPress: () => router.push('/') } : undefined}
            />
          ) : days ? (
            days.map((g) => (
              <View key={g.day} className="gap-2">
                <Body className="font-semibold">{formatDay(g.iso, locale)}</Body>
                {g.viewings.map((v, i) => (
                  <AnimatedItem key={v.id} index={i}>
                    <ViewingCard viewing={v} onPress={() => open(v.id)} />
                  </AnimatedItem>
                ))}
              </View>
            ))
          ) : (
            items.map((v, i) => (
              <AnimatedItem key={v.id} index={i}>
                <ViewingCard viewing={v} onPress={() => open(v.id)} />
              </AnimatedItem>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
