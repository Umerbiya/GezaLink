import { useRouter } from 'expo-router';
import { Calendar } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppointmentCard } from '@/components/appointment-card';
import { ErrorView } from '@/components/errors/error-view';
import { FilterTabBar } from '@/components/ui/filter-tab-bar';
import { ListScreenHeader } from '@/components/ui/list-screen-header';
import { Body, Caption } from '@/components/ui/typography';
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
  const { getByFilter, hydrated, errorKind, reload, retry, retrying } = useAppointments();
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
      <View className="bg-card-bg">
        <ListScreenHeader title={t('appointments.title')} onBack={() => router.back()} />

        <FilterTabBar
          items={filters.map((f) => ({ key: f.key, label: t(f.labelKey), count: getByFilter(f.key).length }))}
          activeKey={activeFilter}
          onChange={setActiveFilter}
        />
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
          errorKind && hydrated ? (
            <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
          ) : (
            <View className="items-center gap-3 rounded-card border border-card-border bg-card-bg py-16">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-brand-tint">
                <Calendar size={22} color={colors.brand.primary} strokeWidth={2} />
              </View>
              <Body className="font-semibold">{!hydrated ? t('appointments.loading') : t(copy.title)}</Body>
              <Caption className="px-8 text-center">{t(copy.hint)}</Caption>
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}
