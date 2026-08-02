import { useRouter } from 'expo-router';
import { Calendar, ChevronLeft, RefreshCw } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppointmentCard } from '@/components/appointment-card';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import type { AppointmentFilter } from '@/lib/appointment-status';
import { useAppointments } from '@/providers/appointments-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MessageKey } from '@/i18n/messages';
import type { Appointment } from '@/types/appointment';

const filters: { key: AppointmentFilter; labelKey: MessageKey }[] = [
  { key: 'all', labelKey: 'appointments.tabAll' },
  { key: 'upcoming', labelKey: 'appointments.tabUpcoming' },
  { key: 'expired', labelKey: 'appointments.tabExpired' },
  { key: 'completed', labelKey: 'appointments.tabCompleted' },
  { key: 'cancelled', labelKey: 'appointments.tabCancelled' },
];

/** Empty-state copy per filter — the title/hint shown when a tab has no appointments. */
const emptyCopy: Record<AppointmentFilter, { title: MessageKey; hint: MessageKey }> = {
  all: { title: 'appointments.emptyAll', hint: 'appointments.emptyAllHint' },
  upcoming: { title: 'appointments.emptyUpcoming', hint: 'appointments.emptyUpcomingHint' },
  expired: { title: 'appointments.emptyExpired', hint: 'appointments.emptyExpiredHint' },
  completed: { title: 'appointments.emptyCompleted', hint: 'appointments.emptyCompletedHint' },
  cancelled: { title: 'appointments.emptyCancelled', hint: 'appointments.emptyCancelledHint' },
};

export default function AppointmentsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { getByFilter, hydrated, error, reload } = useAppointments();
  const [activeFilter, setActiveFilter] = useState<AppointmentFilter>('all');
  const [refreshing, setRefreshing] = useState(false);

  const data = getByFilter(activeFilter);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  const renderItem = useCallback(
    ({ item }: { item: Appointment }) => (
      <AppointmentCard
        appointment={item}
        onPress={() =>
          router.push({ pathname: '/appointments/[id]', params: { id: item.id } })
        }
      />
    ),
    [router],
  );

  const copy = emptyCopy[activeFilter];

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      {/* Header */}
      <View className="flex-row items-center gap-3 px-5 pb-3 pt-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          className="h-10 w-10 items-center justify-center rounded-full bg-card-bg border border-card-border"
        >
          <ChevronLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <Heading level="h2">{t('appointments.title')}</Heading>
      </View>

      {/* Filter tabs — horizontal scroll so the five buckets never crowd. */}
      <View className="pb-3">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
        >
          {filters.map((filter) => {
            const active = activeFilter === filter.key;
            const count = getByFilter(filter.key).length;
            return (
              <Pressable
                key={filter.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setActiveFilter(filter.key)}
                className={cn(
                  'flex-row items-center gap-1.5 rounded-pill px-4 py-2',
                  active ? 'bg-brand-primary' : 'bg-card-bg border border-card-border',
                )}
              >
                <Body
                  className={cn(
                    'text-[13px] font-semibold',
                    active ? 'text-white' : 'text-ink-muted',
                  )}
                >
                  {t(filter.labelKey)}
                </Body>
                {count > 0 ? (
                  <View
                    className={cn(
                      'min-w-5 items-center rounded-full px-1.5 py-0.5',
                      active ? 'bg-white/25' : 'bg-brand-tint',
                    )}
                  >
                    <Caption
                      className={cn(
                        'text-[11px] font-bold',
                        active ? 'text-white' : 'text-brand-primary',
                      )}
                    >
                      {count}
                    </Caption>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Content */}
      <FlatList
        data={data}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View className="h-3" />}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
        }
        ListEmptyComponent={
          <View className="items-center gap-3 rounded-card border border-card-border bg-card-bg py-16">
            <View className="h-12 w-12 items-center justify-center rounded-full bg-brand-tint">
              {error && hydrated ? (
                <RefreshCw size={22} color={colors.danger} strokeWidth={2} />
              ) : (
                <Calendar size={22} color={colors.brand.primary} strokeWidth={2} />
              )}
            </View>
            <Body className="font-semibold">
              {!hydrated
                ? t('appointments.loading')
                : error
                  ? t('appointments.loadError')
                  : t(copy.title)}
            </Body>
            <Caption className="px-8 text-center">
              {error && hydrated ? t('appointments.loadErrorHint') : t(copy.hint)}
            </Caption>
            {error && hydrated ? (
              <Button label={t('common.retry')} variant="secondary" onPress={() => void reload()} />
            ) : null}
          </View>
        }
      />
    </SafeAreaView>
  );
}
