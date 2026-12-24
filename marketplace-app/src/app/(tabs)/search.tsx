import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Bookmark,
  BookmarkPlus,
  Building,
  Building2,
  House,
  Map as MapIcon,
  SearchX,
  SlidersHorizontal,
  Store,
  Trees,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Keyboard, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FiltersSheet, type SubCityOption } from '@/components/filters-sheet';
import { SearchSuggestions } from '@/components/search/search-suggestions';
import { PropertyCard } from '@/components/property-card';
import { SaveSearchSheet } from '@/components/save-search-sheet';
import { type ChipOption, FilterChips } from '@/components/ui/filter-chips';
import { IconButton } from '@/components/ui/icon-button';
import { SearchBar } from '@/components/ui/search-bar';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { orderResults, withPremiumStrip, type ResultSort } from '@/lib/boost';
import { useFavorites } from '@/providers/favorites-provider';
import { FeedFooter } from '@/components/organisms/feed-footer';
import { PropertyCardSkeleton } from '@/components/ui/skeleton';
import { useListingFeed } from '@/hooks/use-listing-feed';
import { useSearchSuggestions } from '@/hooks/use-search-suggestions';
import { useSmartFeed } from '@/hooks/use-smart-feed';
import { fromSearchParams, type SearchSort } from '@/lib/search-query';
import { useFlag } from '@/providers/remote-config-provider';
import { fetchActiveSubCities } from '@/services/api/geography-repo';
import { useListings } from '@/providers/listings-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { PropertyType } from '@/types/property';
import { countActiveFilters, filtersAreEmpty, type SearchFilters } from '@/types/search';
import { useTabBarHeight } from '@/components/navigation/use-tab-bar-height';

const PROPERTY_TYPES = [
  { value: 'House', name: 'wizard.type.house', icon: House },
  { value: 'Apartment', name: 'wizard.type.apartment', icon: Building2 },
  { value: 'Condo', name: 'wizard.type.condo', icon: Building },
  { value: 'Land', name: 'wizard.type.land', icon: Trees },
  { value: 'Commercial', name: 'wizard.type.commercial', icon: Store },
] as const;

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
    subCityId: f.subCityId,
    cityId: f.cityId,
    neighborhood: f.neighborhood,
    amenities: f.amenities,
    verifiedOnly: f.verifiedOnly,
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
      subCityId: typeof f.subCityId === 'string' ? f.subCityId : undefined,
      cityId: typeof f.cityId === 'string' ? f.cityId : undefined,
      neighborhood: typeof f.neighborhood === 'string' ? f.neighborhood : undefined,
      amenities: Array.isArray(f.amenities) ? f.amenities : undefined,
      verifiedOnly: f.verifiedOnly === true ? true : undefined,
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
  const propertyTypes = useMemo<ChipOption[]>(() => PROPERTY_TYPES.map((p) => ({ label: t(p.name), value: p.value, icon: p.icon })), [t]);
  const [refreshing, setRefreshing] = useState(false);

  const initial = parseFiltersParam(params.filters);
  const [text, setText] = useState(initial?.text ?? '');
  const [types, setTypes] = useState<string[]>(initial?.types ?? []);
  const [advanced, setAdvanced] = useState<AdvancedFilters>(initial ? pickAdvanced(initial) : {});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [sort, setSort] = useState<SearchSort>('recommended');
  // Smart search (flag `v2_smart_search`): the server's typo-tolerant search, its Premium strip, suggestions and price sorts.
  const flagOn = useFlag('v2_smart_search');
  // The app's flags can lag the server's: once the server says the smart search is off, this screen uses the legacy feed.
  const [serverOff, setServerOff] = useState(false);
  const smart = flagOn && !serverOff;
  const [focused, setFocused] = useState(false);
  const [subCityOptions, setSubCityOptions] = useState<SubCityOption[]>([]);
  useEffect(() => {
    if (!smart) return;
    let live = true;
    fetchActiveSubCities()
      .then((rows) => live && setSubCityOptions(rows))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [smart]);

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
  // The server filters and orders the pages (50 at a time); this screen no longer filters what it downloaded. With the smart search on,
  // the legacy hook is given no filter (so it makes no request) and the smart one pages the results.
  const legacySort: ResultSort = sort === 'newest' ? 'newest' : 'recommended';
  const legacy = useListingFeed(smart ? {} : filters, legacySort);
  const smartFeed = useSmartFeed(filters, sort, smart);
  const feed = smart ? smartFeed : legacy;
  const smartError = smart ? (smartFeed.error as { message?: string } | null) : null;
  // Latched while rendering (React's "adjust state when a value changes" pattern), so the switch is one render, not an effect's two.
  if (smartError?.message === 'feature_disabled' && !serverOff) setServerOff(true);
  const suggest = useSearchSuggestions(text, smart && focused);
  const showSuggestions = smart && focused && text.trim().length >= 2;

  /** A suggestion picked: its search becomes the screen's filters (the text left over stays in the box). */
  const applyPick = (params: Record<string, string>, label?: string) => {
    const f = fromSearchParams(params, label);
    setText(f.text ?? '');
    setTypes(f.types ?? []);
    const { text: _t, types: _ty, ...rest } = f;
    setAdvanced(rest);
    setFocused(false);
    Keyboard.dismiss();
  };
  const interpretation = smart ? smartFeed.interpretation : null;
  const corrected = interpretation?.words.filter((w) => w.input !== w.term) ?? [];

  const onRefresh = async () => {
    setRefreshing(true);
    await feed.reload();
    setRefreshing(false);
  };
  // S4.5: the Premium strip is cut from the filtered results (so a listing that does not match can never be in it), labelled (R2),
  // and taken out of the list below; "Recommended" is the feed's own order, "Newest" is first publish.
  const legacyCut = withPremiumStrip(orderResults(legacy.items, legacySort), { ...filters });
  const premiumStrip = smart ? smartFeed.premium : legacyCut.strip;
  const results = smart ? [...smartFeed.premium, ...smartFeed.items] : [...legacyCut.strip, ...legacyCut.organic];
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
        <SearchBar
          value={text}
          onChangeText={setText}
          autoFocus
          placeholder={smart ? t('search.smart.placeholder') : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSubmitEditing={() => setFocused(false)}
        />
      </View>
      {showSuggestions ? (
        <SearchSuggestions
          text={text}
          suggestions={suggest.suggestions}
          loading={suggest.loading}
          onSearchText={() => {
            setFocused(false);
            Keyboard.dismiss();
          }}
          onPick={applyPick}
          onOpenListing={openListing}
        />
      ) : null}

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
        {smart ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/map', params: { filters: JSON.stringify(filters) } })}
            className="flex-row items-center gap-1.5 rounded-pill border border-card-border bg-card-bg px-3.5 py-2"
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <MapIcon size={15} color={colors.ink.secondary} strokeWidth={2} />
            <Caption className="font-semibold text-ink-secondary">{t('search.openMap')}</Caption>
          </Pressable>
        ) : null}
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
        onEndReached={feed.loadMore}
        onEndReachedThreshold={1.5}
        ListFooterComponent={
          <FeedFooter
            // A new search over a list that is already there shows its spinner at the foot; one with nothing on screen shows skeletons.
            loadingMore={feed.loadingMore || (feed.loading && results.length > 0)}
            moreFailed={feed.moreFailed}
            hasMore={feed.hasMore}
            count={results.length}
            onRetry={feed.retryMore}
          />
        }
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.primary} />
        }
        ListHeaderComponent={
          <View className="gap-2">
            <Caption>
              {smart && !feed.loading
                ? t('search.smart.total', { count: smartFeed.total.toLocaleString() })
                : `${t('search.resultsCount', { count: results.length })}${feed.hasMore ? '+' : ''}`}
            </Caption>
            {corrected.length > 0 ? (
              <Caption testID="search-corrected">
                {t('search.smart.correctedTo', { words: (interpretation?.words ?? []).map((w) => w.term).join(' ') })}
              </Caption>
            ) : null}
            {interpretation?.relaxed ? <Caption testID="search-relaxed">{t('search.smart.relaxed')}</Caption> : null}
            {interpretation && interpretation.terms.length > 0 ? (
              <View className="flex-row flex-wrap items-center gap-1.5" testID="search-read-as">
                <Caption>{t('search.smart.readAs')}</Caption>
                {interpretation.terms.map((term, i) => (
                  <View key={i} className="rounded-pill bg-brand-tint px-2.5 py-1">
                    <Caption className="font-semibold text-brand-dark">{term.source}</Caption>
                  </View>
                ))}
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {(smart ? (['recommended', 'newest', 'price_asc', 'price_desc'] as const) : (['recommended', 'newest'] as const)).map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sort === s }}
                  onPress={() => setSort(s)}
                  className={sort === s ? 'rounded-pill bg-brand-tint px-3 py-1.5' : 'rounded-pill border border-card-border px-3 py-1.5'}
                >
                  <Caption className={sort === s ? 'font-semibold text-brand-dark' : 'text-ink-secondary'}>
                    {t(
                      s === 'recommended'
                        ? 'search.sortRecommended'
                        : s === 'newest'
                          ? 'search.sortNewest'
                          : s === 'price_asc'
                            ? 'search.sortPriceAsc'
                            : 'search.sortPriceDesc',
                    )}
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
          feed.loading ? (
            <View className="gap-4" testID="search-skeleton">
              <PropertyCardSkeleton />
              <PropertyCardSkeleton />
              <PropertyCardSkeleton />
            </View>
          ) : (
            <View className="items-center gap-2 rounded-card border border-card-border bg-card-bg py-16">
              <SearchX size={28} color={colors.ink.muted} strokeWidth={1.75} />
              <Body className="font-semibold">{smartError ? t('common.error') : t('search.noResults')}</Body>
              <Caption>
                {smartError?.message === 'rate_limited'
                  ? t('search.error.rateLimited')
                  : smartError
                    ? t('search.error.failed')
                    : t('search.noResultsHint')}
              </Caption>
              {smartError ? (
                <Pressable accessibilityRole="button" onPress={() => void smartFeed.reload()} hitSlop={8}>
                  <Caption className="font-semibold text-brand-primary">{t('common.retry')}</Caption>
                </Pressable>
              ) : null}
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
          smart={smart ? { subCities: subCityOptions } : undefined}
        />
      ) : null}
      {saveOpen ? <SaveSearchSheet filters={filters} onClose={() => setSaveOpen(false)} /> : null}
    </SafeAreaView>
  );
}
