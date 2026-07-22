import { useRouter } from 'expo-router';
import { Calendar, ChevronLeft, RefreshCw } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppointmentCard } from '@/components/appointment-card';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useAppointments } from '@/providers/appointments-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { MessageKey } from '@/i18n/messages';
import type { Appointment, AppointmentStatus } from '@/types/appointment';

const tabs: { key: AppointmentStatus; labelKey: MessageKey }[] = [
  { key: 'upcoming', labelKey: 'appointments.tabUpcoming' },
  { key: 'completed', labelKey: 'appointments.tabCompleted' },
  { key: 'cancelled', labelKey: 'appointments.tabCancelled' },
];

export default function AppointmentsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { getByStatus, hydrated, error, reload } = useAppointments();
  const [activeTab, setActiveTab] = useState<AppointmentStatus>('upcoming');
  const [refreshing, setRefreshing] = useState(false);

  const data = getByStatus(activeTab);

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

      {/* Tab bar */}
      <View className="flex-row gap-2 px-5 pb-3">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setActiveTab(tab.key)}
              className={cn(
                'flex-1 items-center rounded-field py-2.5',
                active ? 'bg-brand-primary' : 'bg-card-bg border border-card-border',
              )}
            >
              <Body
                className={cn(
                  'text-[13px] font-semibold',
                  active ? 'text-white' : 'text-ink-muted',
                )}
              >
                {t(tab.labelKey)}
              </Body>
            </Pressable>
          );
        })}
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
                  : activeTab === 'upcoming'
                    ? t('appointments.emptyUpcoming')
                    : activeTab === 'completed'
                      ? t('appointments.emptyCompleted')
                      : t('appointments.emptyCancelled')}
            </Body>
            <Caption className="px-8 text-center">
              {error && hydrated
                ? t('appointments.loadErrorHint')
                : activeTab === 'upcoming'
                  ? t('appointments.emptyUpcomingHint')
                  : activeTab === 'completed'
                    ? t('appointments.emptyCompletedHint')
                    : t('appointments.emptyCancelledHint')}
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
