import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Bookmark,
  BookmarkPlus,
  Building,
  Building2,
  House,
  SearchX,
  SlidersHorizontal,
  Store,
  Trees,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FiltersSheet } from '@/components/filters-sheet';
import { PropertyCard } from '@/components/property-card';
import { SaveSearchSheet } from '@/components/save-search-sheet';
import { type ChipOption, FilterChips } from '@/components/ui/filter-chips';
import { IconButton } from '@/components/ui/icon-button';
import { SearchBar } from '@/components/ui/search-bar';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { orderResults, withPremiumStrip, type ResultSort } from '@/lib/boost';
import { useFavorites } from '@/providers/favorites-provider';
import { useListingFeed } from '@/hooks/use-listing-feed';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { PropertyType } from '@/types/property';
import { countActiveFilters, filtersAreEmpty, type SearchFilters } from '@/types/search';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';

const propertyTypes: ChipOption[] = [
  { label: 'House', value: 'House', icon: House },
  { label: 'Apartment', value: 'Apartment', icon: Building2 },
  { label: 'Condo', value: 'Condo', icon: Building },
  { label: 'Land', value: 'Land', icon: Trees },
  { label: 'Commercial', value: 'Commercial', icon: Store },
];

type AdvancedFilters = Omit<SearchFilters, 'text' | 'types'>;

/** Slider domain for a numeric column: always floored at 0, ceiled to the data max. */
function boundsOf(values: number[]): { min: number; max: number } {
  if (values.length === 0) return { min: 0, max: 0 };
  return { min: 0, max: Math.max(0, Math.ceil(Math.max(...values))) };
}

function pickAdvanced(f: SearchFilters): AdvancedFilters {
  return {
    purpose: f.purpose,
    priceMin: f.priceMin,
    priceMax: f.priceMax,
    areaMin: f.areaMin,
    areaMax: f.areaMax,
    minBeds: f.minBeds,
    minBaths: f.minBaths,
    subcity: f.subcity,
  };
}

function parseFiltersParam(raw: string | string[] | undefined): SearchFilters | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const f = JSON.parse(raw) as Partial<SearchFilters>;
    return {
      text: typeof f.text === 'string' ? f.text : '',
      types: Array.isArray(f.types) ? (f.types as PropertyType[]) : [],
      purpose: f.purpose,
      priceMin: f.priceMin,
      priceMax: f.priceMax,
      areaMin: f.areaMin,
      areaMax: f.areaMax,
      minBeds: f.minBeds,
      minBaths: f.minBaths,
      subcity: f.subcity,
    };
  } catch {
    return null;
  }
}

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ filters?: string }>();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { listings } = useListings();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const tabBarHeight = useTabBarHeight();
  const [refreshing, setRefreshing] = useState(false);

  const initial = parseFiltersParam(params.filters);
  const [text, setText] = useState(initial?.text ?? '');
  const [types, setTypes] = useState<string[]>(initial?.types ?? []);
  const [advanced, setAdvanced] = useState<AdvancedFilters>(initial ? pickAdvanced(initial) : {});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [sort, setSort] = useState<ResultSort>('recommended');

  // Re-apply a saved search when navigated to with a serialized filter set.
  useEffect(() => {
    const f = parseFiltersParam(params.filters);
    if (!f) return;
    const apply = async () => {
      setText(f.text);
      setTypes(f.types);
      setAdvanced(pickAdvanced(f));
    };
    void apply();
  }, [params.filters]);

  const filters: SearchFilters = { text, types: types as PropertyType[], ...advanced };
  // The server filters and orders the pages (50 at a time); this screen no longer filters what it downloaded.
  const feed = useListingFeed(filters, sort);

  const onRefresh = async () => {
    setRefreshing(true);
    await feed.reload();
    setRefreshing(false);
  };
  // S4.5: the Premium strip is cut from the filtered results (so a listing that does not match can never be in it), labelled (R2),
  // and taken out of the list below; "Recommended" is the feed's own order, "Newest" is first publish.
  const { strip: premiumStrip, organic } = withPremiumStrip(orderResults(feed.items, sort), { ...filters });
  const results = [...premiumStrip, ...organic];
  const activeCount = countActiveFilters(filters);
  const canSave = !filtersAreEmpty(filters);
  const subcities = useMemo(
    () => Array.from(new Set(listings.map((l) => l.subcity))).sort(),
    [listings],
  );
  // Slider domains derived from the live data (floored/ceiled to whole units).
  const priceBounds = useMemo(() => boundsOf(listings.map((l) => l.price)), [listings]);
  const areaBounds = useMemo(() => boundsOf(listings.map((l) => l.areaSqm)), [listings]);

  const openListing = (id: string) => router.push({ pathname: '/listing/[id]', params: { id } });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="gap-3 px-5 pb-2 pt-3">
        <View className="flex-row items-center justify-between">
          <Heading level="h2">{t('search.title')}</Heading>
          <IconButton
            accessibilityLabel={t('search.savedSearchesA11y')}
            onPress={() => router.push('/saved-searches')}
            icon={<Bookmark size={20} color={colors.ink.secondary} strokeWidth={2} />}
          />
        </View>
        <SearchBar value={text} onChangeText={setText} autoFocus />
      </View>

      <View className="mt-1">
        <FilterChips options={propertyTypes} value={types} onChange={setTypes} />
      </View>

      <View className="flex-row items-center justify-between px-5 pb-1 pt-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => setFiltersOpen(true)}
          className="flex-row items-center gap-1.5 rounded-pill border border-card-border bg-card-bg px-3.5 py-2"
          style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
        >
          <SlidersHorizontal size={15} color={colors.ink.secondary} strokeWidth={2} />
          <Caption className="font-semibold text-ink-secondary">
            {t('search.filters')}{activeCount > 0 ? ` · ${activeCount}` : ''}
          </Caption>
        </Pressable>
        {canSave ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setSaveOpen(true)}
            className="flex-row items-center gap-1.5 rounded-pill bg-brand-tint px-3.5 py-2"
            style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
          >
            <BookmarkPlus size={15} color={colors.brand.primary} strokeWidth={2} />
            <Caption className="font-semibold text-brand-dark">{t('search.saveSearch')}</Caption>
          </Pressable>
        ) : null}
      </View>

      <FlashList
        data={results}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // FlashList v2 recycles rows, so container `gap` isn't applied — a separator gives the
        // 16px card rhythm and `ListHeaderComponentStyle` restores the header/first-card gap.
        contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: tabBarHeight + 8 }}
        ItemSeparatorComponent={() => <View className="h-4" />}
        // Next page of the server's results when the list nears its end.
        onEndReached={() => void feed.loadMore()}
        onEndReachedThreshold={1.5}
        ListFooterComponent={feed.loadingMore || feed.loading ? <ActivityIndicator className="py-6" color={colors.brand.primary} /> : null}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
        }
        ListHeaderComponent={
          <View className="gap-2">
            <Caption>
              {t('search.resultsCount', { count: results.length })}
              {feed.hasMore ? '+' : ''}
            </Caption>
            <View className="flex-row gap-2">
              {(['recommended', 'newest'] as const).map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sort === s }}
                  onPress={() => setSort(s)}
                  className={sort === s ? 'rounded-pill bg-brand-tint px-3 py-1.5' : 'rounded-pill border border-card-border px-3 py-1.5'}
                >
                  <Caption className={sort === s ? 'font-semibold text-brand-dark' : 'text-ink-secondary'}>
                    {t(s === 'recommended' ? 'search.sortRecommended' : 'search.sortNewest')}
                  </Caption>
                </Pressable>
              ))}
            </View>
            {premiumStrip.length > 0 ? (
              <Caption testID="premium-strip-note">
                {t('search.premiumTitle')}: {t('search.premiumNote')}
              </Caption>
            ) : null}
          </View>
        }
        ListHeaderComponentStyle={{ marginBottom: 16 }}
        ListEmptyComponent={
          feed.loading ? null : (
            <View className="items-center gap-2 rounded-card border border-card-border bg-card-bg py-16">
              <SearchX size={28} color={colors.ink.muted} strokeWidth={1.75} />
              <Body className="font-semibold">{t('search.noResults')}</Body>
              <Caption>{t('search.noResultsHint')}</Caption>
            </View>
          )
        }
        renderItem={({ item, index }) => (
          <PropertyCard
            index={index}
            property={item}
            favorite={isFavorite(item.id)}
            onToggleFavorite={() => toggleFavorite(item.id)}
            onPress={() => openListing(item.id)}
          />
        )}
      />

      {filtersOpen ? (
        <FiltersSheet
          filters={filters}
          subcities={subcities}
          priceBounds={priceBounds}
          areaBounds={areaBounds}
          onClose={() => setFiltersOpen(false)}
          onApply={(next) => setAdvanced(pickAdvanced(next))}
        />
      ) : null}
      {saveOpen ? <SaveSearchSheet filters={filters} onClose={() => setSaveOpen(false)} /> : null}
    </SafeAreaView>
  );
}
