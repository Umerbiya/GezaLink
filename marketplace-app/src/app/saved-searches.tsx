import { useRouter } from 'expo-router';
import { Bell, BellOff, Bookmark, Search, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { FindMeSheet } from '@/components/find-me-sheet';
import { AnimatedItem } from '@/components/ui/animated-item';
import { EmptyState } from '@/components/ui/empty-state';
import { IconButton } from '@/components/ui/icon-button';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useSavedSearches } from '@/providers/saved-searches-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import { describeFilters, type SavedSearch } from '@/types/search';

function SavedSearchRow({
  search,
  onApply,
  onToggleNotify,
  onDelete,
  onFindMe,
}: {
  search: SavedSearch;
  onApply: () => void;
  onToggleNotify: () => void;
  onDelete: () => void;
  onFindMe: () => void;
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

      <View className="mt-3 flex-row items-center justify-between border-t border-card-border pt-3">
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: search.notify }}
          onPress={onToggleNotify}
          className="flex-row items-center gap-2"
        >
          {search.notify ? (
            <Bell size={16} color={colors.brand.primary} strokeWidth={2} />
          ) : (
            <BellOff size={16} color={colors.ink.muted} strokeWidth={2} />
          )}
          <Caption className={search.notify ? 'text-ink' : undefined}>
            {search.notify ? t('savedSearches.notifyOn') : t('savedSearches.notifyOff')}
          </Caption>
        </Pressable>
        <View className="flex-row items-center gap-2">
          {/* Turns this row's passive "tell me if one appears" into "go and look
              for it" — the same pairing the web saved-searches list offers. */}
          <IconButton
            accessibilityLabel={t('findMe.cta')}
            onPress={onFindMe}
            icon={<Search size={18} color={colors.brand.primary} strokeWidth={2} />}
          />
          <Switch
            value={search.notify}
            onValueChange={onToggleNotify}
            trackColor={{ true: colors.brand.primary, false: colors.card.border }}
            thumbColor={colors.white}
          />
          <IconButton
            accessibilityLabel={t('savedSearches.delete')}
            onPress={onDelete}
            icon={<Trash2 size={18} color={colors.danger} strokeWidth={2} />}
          />
        </View>
      </View>
    </View>
  );
}

export default function SavedSearchesScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const { searches, hydrated, errorKind, retry, retrying, removeSearch, toggleNotify } = useSavedSearches();
  // Which row (if any) has the find-me sheet open. Holds the search itself so the
  // sheet can show what is being looked for and cite the saved search it came from.
  const [findMeFor, setFindMeFor] = useState<SavedSearch | null>(null);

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
                onToggleNotify={() => toggleNotify(search.id)}
                onDelete={() => removeSearch(search.id)}
                onFindMe={() => setFindMeFor(search)}
              />
            </AnimatedItem>
          ))}
        </ScrollView>
      )}

      {findMeFor ? (
        <FindMeSheet
          filters={findMeFor.filters}
          savedSearchId={findMeFor.id}
          onClose={() => setFindMeFor(null)}
        />
      ) : null}
    </SafeAreaView>
  );
}
