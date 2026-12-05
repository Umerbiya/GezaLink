import { savedSearchAlerts } from '@Gezalink/api-client';
import { useRouter } from 'expo-router';
import { Bell, BellOff, Bookmark, Search, Trash2 } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { AnimatedItem } from '@/components/ui/animated-item';
import { EmptyState } from '@/components/ui/empty-state';
import { IconButton } from '@/components/ui/icon-button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import { cn } from '@/lib/cn';
import { describeFilters, type AlertFrequency, type SavedSearch } from '@/types/search';

const { ALERT_FREQUENCIES } = savedSearchAlerts;

function SavedSearchRow({
  search,
  onApply,
  onSetFrequency,
  onDelete,
}: {
  search: SavedSearch;
  onApply: () => void;
  onSetFrequency: (frequency: AlertFrequency) => void;
  onDelete: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { query } = useListings();
  const matchCount = query(search.filters).length;
  return (
    <View className="rounded-card border border-card-border bg-card-bg p-4">
      <Pressable
        accessibilityRole="button"
        onPress={onApply}
        className="flex-row items-center gap-3"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        <View className="h-10 w-10 items-center justify-center rounded-full bg-brand-tint">
          <Bookmark size={18} color={colors.brand.primary} strokeWidth={2} />
        </View>
        <View className="flex-1">
          <Body className="font-semibold" numberOfLines={1}>
            {search.name}
          </Body>
          <Caption numberOfLines={1}>{describeFilters(search.filters)}</Caption>
        </View>
        <View className="items-end">
          <Body className="text-[15px] font-bold text-brand-dark">{matchCount}</Body>
          <Caption>{t('savedSearches.matches')}</Caption>
        </View>
      </Pressable>

      <View className="mt-3 gap-2 border-t border-card-border pt-3">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            {search.frequency === 'off' ? (
              <BellOff size={16} color={colors.ink.muted} strokeWidth={2} />
            ) : (
              <Bell size={16} color={colors.brand.primary} strokeWidth={2} />
            )}
            <Caption>{t('savedSearches.frequency')}</Caption>
          </View>
          <IconButton
            accessibilityLabel={t('savedSearches.delete')}
            onPress={onDelete}
            icon={<Trash2 size={18} color={colors.danger} strokeWidth={2} />}
          />
        </View>
        <View className="flex-row gap-2" accessibilityRole="radiogroup" accessibilityLabel={t('savedSearches.frequencyHint')}>
          {ALERT_FREQUENCIES.map((f) => {
            const on = search.frequency === f;
            return (
              <Pressable
                key={f}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => onSetFrequency(f)}
                className={cn('h-9 flex-1 items-center justify-center rounded-pill border', on ? 'border-brand-primary bg-brand-tint' : 'border-card-border bg-card-bg')}
              >
                <Caption className={cn(on && 'font-semibold text-brand-primary')}>{t(`savedSearches.frequency.${f}`)}</Caption>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export default function SavedSearchesScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { searches, hydrated, errorKind, retry, retrying, removeSearch, setFrequency } = useSavedSearches();

  const applySearch = (search: SavedSearch) =>
    router.push({ pathname: '/search', params: { filters: JSON.stringify(search.filters) } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('savedSearches.title')} onBack={() => router.back()} />

      {hydrated && searches.length === 0 ? (
        errorKind ? (
          <View className="flex-1 items-center justify-center px-10">
            <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
          </View>
        ) : (
          <EmptyState
            icon={Bookmark}
            title={t('savedSearches.empty')}
            description={t('savedSearches.emptyHint')}
            action={{
              label: t('savedSearches.goToSearch'),
              onPress: () => router.push('/search'),
              leftIcon: <Search size={17} color={colors.white} strokeWidth={2.2} />,
            }}
          />
        )
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, gap: 12 }}
        >
          {searches.map((search, i) => (
            <AnimatedItem key={search.id} index={i}>
              <SavedSearchRow
                search={search}
                onApply={() => applySearch(search)}
                onSetFrequency={(f) => setFrequency(search.id, f)}
                onDelete={() => removeSearch(search.id)}
              />
            </AnimatedItem>
          ))}
        </ScrollView>
      )}

    </SafeAreaView>
  );
}
